import { prisma, type DocumentVersion } from "@doc-review/db";
import { LOCK_STALE_MS } from "@doc-review/shared";

/**
 * Claim a version for extraction via a Postgres row update.
 * Returns the claimed row, or null if another worker owns it / already extracted.
 */
export async function claimVersion(
  versionId: string,
  now = new Date(),
): Promise<DocumentVersion | null> {
  const staleBefore = new Date(now.getTime() - LOCK_STALE_MS);

  const claimed = await prisma.$executeRaw`
    UPDATE "DocumentVersion"
    SET
      status = 'extracting',
      "lockedAt" = ${now},
      "errorMessage" = NULL,
      "updatedAt" = ${now}
    WHERE id = ${versionId}
      AND (
        status = 'queued'
        OR status = 'failed'
        OR (status = 'extracting' AND ("lockedAt" IS NULL OR "lockedAt" < ${staleBefore}))
      )
  `;

  if (claimed === 0) {
    return null;
  }

  return prisma.documentVersion.findUnique({ where: { id: versionId } });
}

export async function isAlreadyExtracted(versionId: string): Promise<boolean> {
  const v = await prisma.documentVersion.findUnique({
    where: { id: versionId },
    select: { status: true },
  });
  return v?.status === "extracted";
}
