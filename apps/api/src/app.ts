import Fastify, { type FastifyInstance } from "fastify";
import cors from "@fastify/cors";
import multipart from "@fastify/multipart";
import {
  createExtractionQueue,
  createRedisConnection,
  enqueueExtraction,
  prisma,
  requeueExtraction,
  type Prisma,
} from "@doc-review/db";
import {
  isDocumentType,
  MAX_UPLOAD_BYTES,
  reviewBodySchema,
} from "@doc-review/shared";
import type { Queue } from "bullmq";
import type { ExtractionJobData } from "@doc-review/db";
import type { Redis } from "ioredis";
import { shouldShowPrevious } from "./previous.js";
import { computeProgress } from "./progress.js";
import { isPdf, savePdf } from "./storage.js";

export type ApiDeps = {
  redis?: Redis;
  queue?: Queue<ExtractionJobData>;
};

export async function buildApp(deps: ApiDeps = {}): Promise<{
  app: FastifyInstance;
  redis: Redis;
  queue: Queue<ExtractionJobData>;
}> {
  const redis = deps.redis ?? createRedisConnection();
  const queue = deps.queue ?? createExtractionQueue(redis);

  const app = Fastify({
    logger: true,
    bodyLimit: MAX_UPLOAD_BYTES + 1024,
  });

  await app.register(cors, { origin: true });
  await app.register(multipart, {
    limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 },
  });

  app.get("/health", async () => ({ ok: true }));

  app.get("/documents", async () => {
    const documents = await prisma.document.findMany({
      orderBy: { createdAt: "asc" },
      include: {
        versions: {
          orderBy: { number: "desc" },
          take: 1,
          include: {
            values: { include: { review: true } },
          },
        },
      },
    });

    return documents.map((doc) => {
      const current = doc.versions[0] ?? null;
      return {
        id: doc.id,
        type: doc.type,
        title: doc.title,
        currentVersion: current
          ? {
              id: current.id,
              number: current.number,
              status: current.status,
              errorMessage: current.errorMessage,
            }
          : null,
        progress: current ? computeProgress(current.values) : emptyProgress(),
      };
    });
  });

  app.post("/documents", async (req, reply) => {
    const file = await req.file();
    if (!file) {
      return reply.status(400).send({ error: "file is required" });
    }

    const typeField = (file.fields.type as { value?: string } | undefined)?.value;
    const titleField = (file.fields.title as { value?: string } | undefined)?.value;

    if (!typeField || !isDocumentType(typeField)) {
      return reply.status(400).send({
        error: "type must be invoice, lease, or market_report",
      });
    }

    const buffer = await file.toBuffer();
    if (!isPdf(buffer, file.filename)) {
      return reply.status(400).send({ error: "file must be a PDF" });
    }
    if (buffer.length === 0) {
      return reply.status(400).send({ error: "file is empty" });
    }

    const title = titleField?.trim() || file.filename || `Untitled ${typeField}`;

    const document = await prisma.document.create({
      data: {
        type: typeField,
        title,
      },
    });

    const storagePath = await savePdf(buffer, document.id, 1);
    const version = await prisma.documentVersion.create({
      data: {
        documentId: document.id,
        number: 1,
        storagePath,
        status: "queued",
      },
    });

    await enqueueExtraction(queue, version.id);

    return reply.status(202).send({
      id: document.id,
      type: document.type,
      title: document.title,
      version: {
        id: version.id,
        number: version.number,
        status: version.status,
      },
    });
  });

  app.post("/documents/:id/versions", async (req, reply) => {
    const { id } = req.params as { id: string };
    const document = await prisma.document.findUnique({ where: { id } });
    if (!document) {
      return reply.status(404).send({ error: "document not found" });
    }

    const file = await req.file();
    if (!file) {
      return reply.status(400).send({ error: "file is required" });
    }

    const buffer = await file.toBuffer();
    if (!isPdf(buffer, file.filename)) {
      return reply.status(400).send({ error: "file must be a PDF" });
    }
    if (buffer.length === 0) {
      return reply.status(400).send({ error: "file is empty" });
    }

    const last = await prisma.documentVersion.findFirst({
      where: { documentId: id },
      orderBy: { number: "desc" },
    });
    const nextNumber = (last?.number ?? 0) + 1;
    const storagePath = await savePdf(buffer, id, nextNumber);

    const version = await prisma.documentVersion.create({
      data: {
        documentId: id,
        number: nextNumber,
        storagePath,
        status: "queued",
      },
    });

    await enqueueExtraction(queue, version.id);

    return reply.status(202).send({
      id: document.id,
      version: {
        id: version.id,
        number: version.number,
        status: version.status,
      },
    });
  });

  app.get("/documents/:id", async (req, reply) => {
    const { id } = req.params as { id: string };
    const versionParam = (req.query as { version?: string }).version;

    const document = await prisma.document.findUnique({ where: { id } });
    if (!document) {
      return reply.status(404).send({ error: "document not found" });
    }

    let version;
    if (versionParam) {
      const number = Number(versionParam);
      version = await prisma.documentVersion.findUnique({
        where: {
          documentId_number: { documentId: id, number },
        },
        include: {
          values: { include: { review: true }, orderBy: { fieldKey: "asc" } },
        },
      });
    } else {
      version = await prisma.documentVersion.findFirst({
        where: { documentId: id },
        orderBy: { number: "desc" },
        include: {
          values: { include: { review: true }, orderBy: { fieldKey: "asc" } },
        },
      });
    }

    if (!version) {
      return reply.status(404).send({ error: "version not found" });
    }

    const versions = await prisma.documentVersion.findMany({
      where: { documentId: id },
      orderBy: { number: "asc" },
      select: { id: true, number: true, status: true },
    });

    const previousVersion =
      version.number > 1
        ? await prisma.documentVersion.findFirst({
            where: {
              documentId: id,
              number: { lt: version.number },
              status: "extracted",
            },
            orderBy: { number: "desc" },
            include: {
              values: { include: { review: true } },
            },
          })
        : null;

    const prevByKey = new Map(
      (previousVersion?.values ?? []).map((v) => [v.fieldKey, v]),
    );

    const values = version.values.map((v) => {
      const prev = prevByKey.get(v.fieldKey) ?? null;
      const showPrevious = shouldShowPrevious(
        {
          evidenceLine: v.evidenceLine,
          normalizedValue: v.normalizedValue,
          isGap: v.isGap,
          review: v.review ? { carriedOver: v.review.carriedOver } : null,
        },
        prev
          ? {
              evidenceLine: prev.evidenceLine,
              normalizedValue: prev.normalizedValue,
              isGap: prev.isGap,
            }
          : null,
      );

      return {
        id: v.id,
        fieldKey: v.fieldKey,
        fieldType: v.fieldType,
        rawValue: v.rawValue,
        normalizedValue: v.normalizedValue,
        evidence: v.evidence,
        evidenceStart: v.evidenceStart,
        evidenceEnd: v.evidenceEnd,
        evidenceLine: v.evidenceLine,
        isGap: v.isGap,
        gapReason: v.gapReason,
        review: v.review
          ? {
              id: v.review.id,
              decision: v.review.decision,
              correctedValue: v.review.correctedValue,
              note: v.review.note,
              carriedOver: v.review.carriedOver,
            }
          : null,
        previous:
          showPrevious && prev
            ? {
                rawValue: prev.rawValue,
                normalizedValue: prev.normalizedValue,
                evidence: prev.evidence,
                isGap: prev.isGap,
                gapReason: prev.gapReason,
                evidenceLine: prev.evidenceLine,
                review: prev.review
                  ? {
                      decision: prev.review.decision,
                      correctedValue: prev.review.correctedValue,
                      note: prev.review.note,
                    }
                  : null,
              }
            : null,
      };
    });

    return {
      id: document.id,
      type: document.type,
      title: document.title,
      versions,
      version: {
        id: version.id,
        number: version.number,
        status: version.status,
        errorMessage: version.errorMessage,
        parsedText: version.parsedText,
      },
      values,
      progress: computeProgress(version.values),
    };
  });

  app.get("/documents/:id/progress", async (req, reply) => {
    const { id } = req.params as { id: string };
    const document = await prisma.document.findUnique({ where: { id } });
    if (!document) {
      return reply.status(404).send({ error: "document not found" });
    }

    const version = await prisma.documentVersion.findFirst({
      where: { documentId: id },
      orderBy: { number: "desc" },
      include: { values: { include: { review: true } } },
    });

    if (!version) {
      return reply.status(404).send({ error: "version not found" });
    }

    return computeProgress(version.values);
  });

  app.post("/documents/:id/retry", async (req, reply) => {
    const { id } = req.params as { id: string };
    const versionParam = (req.query as { version?: string }).version;
    let version;
    if (versionParam) {
      const number = Number(versionParam);
      if (!Number.isInteger(number)) {
        return reply.status(400).send({ error: "version must be an integer" });
      }
      version = await prisma.documentVersion.findUnique({
        where: { documentId_number: { documentId: id, number } },
      });
    } else {
      version = await prisma.documentVersion.findFirst({
        where: { documentId: id },
        orderBy: { number: "desc" },
      });
    }
    if (!version) {
      return reply.status(404).send({ error: "document not found" });
    }
    if (version.status !== "failed") {
      return reply.status(409).send({
        error: "only failed versions can be retried",
        status: version.status,
      });
    }

    await prisma.documentVersion.update({
      where: { id: version.id },
      data: { status: "queued", errorMessage: null, lockedAt: null },
    });
    await requeueExtraction(queue, version.id);

    return reply.status(202).send({
      versionId: version.id,
      status: "queued",
    });
  });

  app.post("/values/:id/review", async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = reviewBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.status(400).send({
        error: "invalid review body",
        details: parsed.error.flatten(),
      });
    }
    const body = parsed.data;

    const value = await prisma.extractedValue.findUnique({
      where: { id },
      include: {
        documentVersion: true,
        review: true,
      },
    });
    if (!value) {
      return reply.status(404).send({ error: "value not found" });
    }
    if (value.documentVersion.status !== "extracted") {
      return reply.status(409).send({
        error: "cannot review until version is extracted",
      });
    }
    if (body.decision === "approved" && value.isGap) {
      return reply.status(400).send({
        error: "gaps cannot be approved; correct them instead",
      });
    }
    if (body.decision === "corrected" && !body.value.trim()) {
      return reply.status(400).send({ error: "correction requires a value" });
    }

    const data: Prisma.ReviewUncheckedCreateInput = {
      extractedValueId: id,
      decision: body.decision,
      correctedValue:
        body.decision === "corrected" ? body.value.trim() : null,
      note: body.decision === "corrected" ? (body.note ?? null) : null,
      carriedOver: false,
      carriedFromReviewId: null,
    };

    const review = await prisma.review.upsert({
      where: { extractedValueId: id },
      create: data,
      update: {
        decision: data.decision,
        correctedValue: data.correctedValue,
        note: data.note,
        carriedOver: false,
        carriedFromReviewId: null,
      },
    });

    return {
      id: review.id,
      extractedValueId: id,
      decision: review.decision,
      correctedValue: review.correctedValue,
      note: review.note,
      carriedOver: review.carriedOver,
    };
  });

  app.addHook("onClose", async () => {
    if (!deps.queue) await queue.close();
    if (!deps.redis) await redis.quit();
  });

  return { app, redis, queue };
}

function emptyProgress() {
  return {
    pending: 0,
    approved: 0,
    corrected: 0,
    carriedOver: 0,
    gaps: 0,
  };
}
