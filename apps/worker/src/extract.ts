import { readFile } from "node:fs/promises";
import {
  prisma,
  type DocumentType as DbDocumentType,
} from "@doc-review/db";
import {
  carryOver,
  createLlmClient,
  LlmExtractError,
  MissingLlmKeyError,
  parsePdf,
  processLlmResult,
  type CarryField,
  type LlmClient,
  type ProcessedValue,
} from "@doc-review/extraction";
import type { DocumentType } from "@doc-review/shared";
import { claimVersion, isAlreadyExtracted } from "./claim.js";

export type ExtractDeps = {
  llm?: LlmClient;
};

/**
 * An earlier version is still queued or extracting, so carry-over cannot
 * run yet. The worker delays the BullMQ job instead of holding a slot.
 */
export async function priorVersionsPending(
  documentId: string,
  number: number,
): Promise<boolean> {
  const blocking = await prisma.documentVersion.count({
    where: {
      documentId,
      number: { lt: number },
      status: { in: ["queued", "extracting"] },
    },
  });
  return blocking > 0;
}

async function releaseClaim(versionId: string): Promise<void> {
  await prisma.documentVersion.update({
    where: { id: versionId },
    data: { status: "queued", lockedAt: null },
  });
}

export async function processExtractionJob(
  versionId: string,
  deps: ExtractDeps = {},
): Promise<"skipped" | "extracted" | "failed" | "delay"> {
  if (await isAlreadyExtracted(versionId)) {
    return "skipped";
  }

  const preview = await prisma.documentVersion.findUnique({
    where: { id: versionId },
    select: { documentId: true, number: true, status: true },
  });
  if (!preview) return "skipped";

  if (await priorVersionsPending(preview.documentId, preview.number)) {
    if (preview.status === "extracting") await releaseClaim(versionId);
    return "delay";
  }

  const claimed = await claimVersion(versionId);
  if (!claimed) {
    if (await isAlreadyExtracted(versionId)) return "skipped";
    // Another worker holds the lock
    return "skipped";
  }

  const version = await prisma.documentVersion.findUniqueOrThrow({
    where: { id: versionId },
    include: { document: true },
  });

  if (await priorVersionsPending(version.documentId, version.number)) {
    await releaseClaim(versionId);
    return "delay";
  }

  const llm = deps.llm ?? createLlmClient();
  let runId: string | null = null;

  try {
    const buffer = await readFile(version.storagePath);
    const parsedText = await parsePdf(buffer);
    if (!parsedText.trim()) {
      throw new Error("no_text: PDF produced empty text");
    }

    const documentType = version.document.type as DocumentType;
    const { prompt, result, rawResponse } = await llm.extract(
      documentType,
      parsedText,
    );

    const run = await prisma.extractionRun.create({
      data: {
        documentVersionId: versionId,
        model: llm.modelName,
        prompt,
        rawResponse,
        status: "running",
      },
    });
    runId = run.id;

    const processed = processLlmResult(documentType, parsedText, result);

    const previous = await loadPreviousFields(
      version.documentId,
      version.number,
    );
    const decisions = carryOver(
      previous,
      processed.map((p) => ({
        fieldKey: p.fieldKey,
        normalizedValue: p.normalizedValue,
        evidenceLine: p.evidenceLine,
        isGap: p.isGap,
      })),
    );

    await prisma.$transaction(async (tx) => {
      await tx.documentVersion.update({
        where: { id: versionId },
        data: {
          parsedText,
          status: "extracted",
          errorMessage: null,
          lockedAt: null,
        },
      });

      await tx.extractionRun.update({
        where: { id: run.id },
        data: {
          status: "succeeded",
          finishedAt: new Date(),
        },
      });

      for (const value of processed) {
        const upserted = await tx.extractedValue.upsert({
          where: {
            documentVersionId_fieldKey: {
              documentVersionId: versionId,
              fieldKey: value.fieldKey,
            },
          },
          create: toValueCreate(versionId, value),
          update: toValueUpdate(value),
        });

        const decision = decisions.find((d) => d.fieldKey === value.fieldKey);
        if (decision?.action === "carry") {
          await tx.review.upsert({
            where: { extractedValueId: upserted.id },
            create: {
              extractedValueId: upserted.id,
              decision: decision.decision,
              correctedValue: decision.correctedValue,
              note: decision.note,
              carriedOver: true,
              carriedFromReviewId: decision.fromReviewId,
            },
            update: {
              decision: decision.decision,
              correctedValue: decision.correctedValue,
              note: decision.note,
              carriedOver: true,
              carriedFromReviewId: decision.fromReviewId,
            },
          });
        }
      }
    });

    return "extracted";
  } catch (err) {
    const message =
      err instanceof MissingLlmKeyError
        ? err.message
        : err instanceof Error
          ? err.message
          : String(err);
    const prompt =
      err instanceof LlmExtractError ? err.prompt : "(failed before prompt)";
    const rawResponse =
      err instanceof LlmExtractError ? (err.rawResponse ?? null) : null;

    if (runId) {
      await prisma.extractionRun.update({
        where: { id: runId },
        data: {
          status: "failed",
          errorMessage: message,
          rawResponse: rawResponse ?? undefined,
          finishedAt: new Date(),
        },
      });
    } else {
      await prisma.extractionRun.create({
        data: {
          documentVersionId: versionId,
          model: llm.modelName,
          prompt,
          rawResponse,
          status: "failed",
          errorMessage: message,
          finishedAt: new Date(),
        },
      });
    }

    // Missing key will not recover on retry — fail visibly now.
    if (err instanceof MissingLlmKeyError) {
      await markVersionFailed(versionId, message);
      return "failed";
    }

    // Release the claim so BullMQ's next attempt can re-claim immediately
    // instead of seeing a fresh extracting lock and "skipping" forever.
    await prisma.documentVersion.update({
      where: { id: versionId },
      data: { status: "queued", lockedAt: null, errorMessage: message },
    });

    // Re-throw so BullMQ can retry; final failure handler marks failed.
    throw Object.assign(new Error(message), { versionId });
  }
}

export async function markVersionFailed(
  versionId: string,
  errorMessage: string,
): Promise<void> {
  await prisma.documentVersion.update({
    where: { id: versionId },
    data: {
      status: "failed",
      errorMessage: errorMessage.slice(0, 2000),
      lockedAt: null,
    },
  });
}

async function loadPreviousFields(
  documentId: string,
  number: number,
): Promise<CarryField[]> {
  if (number <= 1) return [];

  const prev = await prisma.documentVersion.findFirst({
    where: {
      documentId,
      number: { lt: number },
      status: "extracted",
    },
    orderBy: { number: "desc" },
    include: {
      values: { include: { review: true } },
    },
  });

  if (!prev) return [];

  return prev.values.map((v) => ({
    fieldKey: v.fieldKey,
    normalizedValue: v.normalizedValue,
    evidenceLine: v.evidenceLine,
    isGap: v.isGap,
    review: v.review
      ? {
          id: v.review.id,
          decision: v.review.decision,
          correctedValue: v.review.correctedValue,
          note: v.review.note,
        }
      : null,
  }));
}

function toValueCreate(versionId: string, value: ProcessedValue) {
  return {
    documentVersionId: versionId,
    fieldKey: value.fieldKey,
    fieldType: value.fieldType,
    rawValue: value.rawValue,
    normalizedValue: value.normalizedValue,
    evidence: value.evidence,
    evidenceStart: value.evidenceStart,
    evidenceEnd: value.evidenceEnd,
    evidenceLine: value.evidenceLine,
    isGap: value.isGap,
    gapReason: value.gapReason,
  };
}

function toValueUpdate(value: ProcessedValue) {
  return {
    fieldType: value.fieldType,
    rawValue: value.rawValue,
    normalizedValue: value.normalizedValue,
    evidence: value.evidence,
    evidenceStart: value.evidenceStart,
    evidenceEnd: value.evidenceEnd,
    evidenceLine: value.evidenceLine,
    isGap: value.isGap,
    gapReason: value.gapReason,
  };
}

// silence unused import if DocumentType alias unused in some builds
void (0 as unknown as DbDocumentType);
