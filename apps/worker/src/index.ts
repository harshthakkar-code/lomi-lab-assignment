import { Worker } from "bullmq";
import {
  createExtractionQueue,
  createRedisConnection,
  type ExtractionJobData,
} from "@doc-review/db";
import { EXTRACTION_QUEUE } from "@doc-review/shared";
import { createLlmClient } from "@doc-review/extraction";
import { markVersionFailed, processExtractionJob } from "./extract.js";
import { reconcileOrphanedVersions, startReconciler } from "./reconcile.js";

async function main() {
  const redis = createRedisConnection();
  const queue = createExtractionQueue(redis);
  const llm = createLlmClient();

  console.log(`[worker] starting with model=${llm.modelName}`);

  const worker = new Worker<ExtractionJobData>(
    EXTRACTION_QUEUE,
    async (job) => {
      console.log(`[worker] extract ${job.data.versionId} (attempt ${job.attemptsMade + 1})`);
      return processExtractionJob(job.data.versionId, { llm });
    },
    {
      connection: redis,
      concurrency: 2,
    },
  );

  worker.on("failed", async (job, err) => {
    if (!job) return;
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
