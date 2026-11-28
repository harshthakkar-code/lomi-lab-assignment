import { DelayedError, Worker } from "bullmq";
import {
  createExtractionQueue,
  createRedisConnection,
  type ExtractionJobData,
} from "@doc-review/db";
import { EXTRACTION_QUEUE } from "@doc-review/shared";
import { createLlmClient } from "@doc-review/extraction";
import { markVersionFailed, processExtractionJob } from "./extract.js";
import { reconcileOrphanedVersions, startReconciler } from "./reconcile.js";

/** How long a newer version waits before checking the previous one again. */
const PRIOR_VERSION_DELAY_MS = 3_000;

async function main() {
  const redis = createRedisConnection();
  const queue = createExtractionQueue(redis);
  const llm = createLlmClient();

  console.log(`[worker] starting with model=${llm.modelName}`);

  const worker = new Worker<ExtractionJobData>(
    EXTRACTION_QUEUE,
    async (job, token) => {
      console.log(`[worker] extract ${job.data.versionId} (attempt ${job.attemptsMade + 1})`);
      const result = await processExtractionJob(job.data.versionId, { llm });
      if (result === "delay") {
        if (!token) {
          throw new Error("cannot delay extraction without a worker lock token");
        }
        await job.moveToDelayed(Date.now() + PRIOR_VERSION_DELAY_MS, token);
        throw new DelayedError();
      }
      return result;
    },
    {
      connection: redis,
      concurrency: 2,
    },
  );

  worker.on("failed", async (job, err) => {
    if (!job) return;
    if (err instanceof DelayedError || err.name === "DelayedError") return;
    const maxAttempts = job.opts.attempts ?? 3;
    if (job.attemptsMade >= maxAttempts) {
      console.error(
        `[worker] permanently failed ${job.data.versionId}: ${err.message}`,
      );
      await markVersionFailed(job.data.versionId, err.message);
    } else {
      console.warn(
        `[worker] attempt failed ${job.data.versionId}: ${err.message}`,
      );
    }
  });

  worker.on("completed", (job, result) => {
    console.log(`[worker] completed ${job.data.versionId} → ${result}`);
  });

  const n = await reconcileOrphanedVersions(queue);
  if (n > 0) console.log(`[worker] boot reconciler re-queued ${n}`);
  const timer = startReconciler(queue, 30_000);

  const shutdown = async () => {
    clearInterval(timer);
    await worker.close();
    await queue.close();
    await redis.quit();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
