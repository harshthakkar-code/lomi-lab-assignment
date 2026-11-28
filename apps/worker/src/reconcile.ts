import {
  createExtractionQueue,
  jobIdForVersion,
  prisma,
  requeueExtraction,
  type ExtractionJobData,
} from "@doc-review/db";
import type { Queue } from "bullmq";

/**
 * Re-enqueue versions that are queued/extracting but have no live BullMQ job.
 * Survives Redis FLUSHALL and worker restarts. Never touches extracted/failed.
 */
export async function reconcileOrphanedVersions(
  queue: Queue<ExtractionJobData>,
): Promise<number> {
  const versions = await prisma.documentVersion.findMany({
    where: { status: { in: ["queued", "extracting"] } },
    select: { id: true },
  });

  let requeued = 0;
  for (const v of versions) {
    const job = await queue.getJob(jobIdForVersion(v.id));
    const state = job ? await job.getState() : "unknown";
    // "delayed" is a newer version waiting on an earlier one. Leave that job.
    const needsJob =
      !job || ["completed", "failed", "unknown"].includes(state);

    if (!needsJob) continue;

    if (job) {
      await job.remove().catch(() => undefined);
    }

    // Release any stale in-memory lock so the next worker claim can succeed.
    await prisma.documentVersion.update({
      where: { id: v.id },
      data: { status: "queued", lockedAt: null },
    });
    await requeueExtraction(queue, v.id);
    requeued += 1;
  }
  return requeued;
}

export function startReconciler(
  queue: Queue<ExtractionJobData>,
  intervalMs = 30_000,
): NodeJS.Timeout {
  const tick = async () => {
    try {
      const n = await reconcileOrphanedVersions(queue);
      if (n > 0) {
        console.log(`[reconciler] re-queued ${n} orphaned version(s)`);
      }
    } catch (err) {
      console.error("[reconciler] error", err);
    }
  };
  void tick();
  return setInterval(tick, intervalMs);
}

// re-export for tests that construct a queue
export { createExtractionQueue };
