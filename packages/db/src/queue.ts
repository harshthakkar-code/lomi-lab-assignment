import { Queue, type ConnectionOptions } from "bullmq";
import { Redis } from "ioredis";
import { EXTRACTION_QUEUE } from "@doc-review/shared";

export type ExtractionJobData = {
  versionId: string;
};

export function createRedisConnection(redisUrl = process.env.REDIS_URL) {
  if (!redisUrl) {
    throw new Error("REDIS_URL is required");
  }
  return new Redis(redisUrl, {
    maxRetriesPerRequest: null,
  });
}

export function createExtractionQueue(connection: ConnectionOptions) {
  return new Queue<ExtractionJobData>(EXTRACTION_QUEUE, {
    connection,
    defaultJobOptions: {
      attempts: 3,
      backoff: {
        type: "exponential",
        delay: 2000,
      },
      removeOnComplete: 100,
      removeOnFail: 100,
    },
  });
}

export function jobIdForVersion(versionId: string): string {
  // BullMQ forbids ':' in custom job ids
  return `extract-${versionId}`;
}

export async function enqueueExtraction(
  queue: Queue<ExtractionJobData>,
  versionId: string,
): Promise<void> {
  const id = jobIdForVersion(versionId);
  const existing = await queue.getJob(id);
  if (existing) {
    const state = await existing.getState();
    if (state === "active" || state === "waiting" || state === "delayed") {
      return;
    }
    await existing.remove().catch(() => undefined);
  }
  await queue.add(
    "extract",
    { versionId },
    {
      jobId: id,
    },
  );
}

export async function requeueExtraction(
  queue: Queue<ExtractionJobData>,
  versionId: string,
): Promise<void> {
  await enqueueExtraction(queue, versionId);
}
