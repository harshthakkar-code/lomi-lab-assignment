/**
 * End-to-end extraction pipeline against Testcontainers Postgres + Redis.
 * Requires Docker. Skipped unless RUN_INTEGRATION=1.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { copyFileSync, mkdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { PostgreSqlContainer } from "@testcontainers/postgresql";
import { RedisContainer } from "@testcontainers/redis";
import { execSync } from "node:child_process";
import {
  createExtractionQueue,
  createRedisConnection,
  prisma,
  reconnectPrisma,
} from "@doc-review/db";
import { createFakeLlmClient } from "@doc-review/extraction";
import type { StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import type { StartedRedisContainer } from "@testcontainers/redis";
import type { Queue } from "bullmq";
import type { ExtractionJobData } from "@doc-review/db";
import type { Redis } from "ioredis";

const run = process.env.RUN_INTEGRATION === "1";
const repoRoot = resolve(process.cwd(), "../..");

describe.skipIf(!run)("extraction pipeline", () => {
  let pg: StartedPostgreSqlContainer;
  let redisContainer: StartedRedisContainer;
  let redis: Redis;
  let queue: Queue<ExtractionJobData>;
  let uploadDir: string;
  let processExtractionJob: typeof import("./extract.js").processExtractionJob;
  let markVersionFailed: typeof import("./extract.js").markVersionFailed;
  let reconcileOrphanedVersions: typeof import("./reconcile.js").reconcileOrphanedVersions;

  beforeAll(async () => {
    pg = await new PostgreSqlContainer("postgres:16-alpine").start();
    redisContainer = await new RedisContainer("redis:7-alpine").start();

    process.env.DATABASE_URL = pg.getConnectionUri();
    process.env.REDIS_URL = redisContainer.getConnectionUrl();
    uploadDir = join(repoRoot, "data/uploads-integration");
    mkdirSync(uploadDir, { recursive: true });
    process.env.UPLOAD_DIR = uploadDir;

    execSync("pnpm --filter @doc-review/db migrate:deploy", {
      cwd: repoRoot,
      env: { ...process.env },
      stdio: "inherit",
    });

    await reconnectPrisma();
    // Dynamic import so claim/extract modules bind to the reconnected client usage path
    ({ processExtractionJob, markVersionFailed } = await import("./extract.js"));
    ({ reconcileOrphanedVersions } = await import("./reconcile.js"));
    redis = createRedisConnection();
    queue = createExtractionQueue(redis);
  }, 120_000);

  afterAll(async () => {
    await queue?.close();
    await redis?.quit();
    await prisma.$disconnect();
    await pg?.stop();
    await redisContainer?.stop();
  });

  it("extracts idempotently and carries reviews on unchanged evidence", async () => {
    const pdfPath = join(uploadDir, "inv-v1.pdf");
    copyFileSync(
      join(repoRoot, "fixtures/documents/invoice-001.pdf"),
      pdfPath,
    );

    const doc = await prisma.document.create({
      data: {
        type: "invoice",
        title: "Pipeline Invoice",
        versions: {
          create: {
            number: 1,
            storagePath: pdfPath,
            status: "queued",
          },
        },
      },
      include: { versions: true },
    });
    const v1 = doc.versions[0]!;

    const llm = createFakeLlmClient(async () => ({
      prompt: "test-prompt",
      rawResponse: JSON.stringify({ ok: true }),
      result: {
        fields: [
          {
            field: "invoice_number",
            value: "INV-2025-0847",
            evidence: "Invoice Number: INV-2025-0847",
            gap: false,
          },
          {
            field: "issue_date",
            value: "2025-09-14",
            evidence: "Issue Date: 2025-09-14",
            gap: false,
          },
          {
            field: "due_date",
            value: "2025-10-14",
            evidence: "Due Date: 2025-10-14",
            gap: false,
          },
          {
            field: "vendor_name",
            value: "MERIDIAN OFFICE SUPPLIES LLC",
            evidence: "MERIDIAN OFFICE SUPPLIES LLC",
            gap: false,
          },
          {
            field: "total_amount",
            value: "$5,230.29",
            evidence: "Total Due:      $5,230.29",
            gap: false,
          },
        ],
      },
    }));

    const result = await processExtractionJob(v1.id, { llm });
    expect(result).toBe("extracted");

    const values = await prisma.extractedValue.findMany({
      where: { documentVersionId: v1.id },
    });
    expect(values).toHaveLength(5);

    const runs = await prisma.extractionRun.findMany({
      where: { documentVersionId: v1.id },
    });
    expect(runs.length).toBeGreaterThanOrEqual(1);
    expect(runs[0]?.prompt).toContain("test-prompt");

    // Second run must not duplicate
    const second = await processExtractionJob(v1.id, { llm });
    expect(second).toBe("skipped");
    expect(
      await prisma.extractedValue.count({
        where: { documentVersionId: v1.id },
      }),
    ).toBe(5);

    // Approve a couple fields
    const inv = values.find((v) => v.fieldKey === "invoice_number")!;
    const due = values.find((v) => v.fieldKey === "due_date")!;
    await prisma.review.create({
      data: {
        extractedValueId: inv.id,
        decision: "approved",
      },
    });
    await prisma.review.create({
      data: {
        extractedValueId: due.id,
        decision: "approved",
      },
    });

    // Version 2 with changed due date evidence in LLM output
    const pdf2 = join(uploadDir, "inv-v2.pdf");
    copyFileSync(
      join(repoRoot, "fixtures/documents/invoice-001.v2.pdf"),
      pdf2,
    );
    const v2 = await prisma.documentVersion.create({
      data: {
        documentId: doc.id,
        number: 2,
        storagePath: pdf2,
        status: "queued",
      },
    });

    const llm2 = createFakeLlmClient(async () => ({
      prompt: "test-prompt-v2",
      rawResponse: "{}",
      result: {
        fields: [
          {
            field: "invoice_number",
            value: "INV-2025-0847",
            evidence: "Invoice Number: INV-2025-0847",
            gap: false,
          },
          {
            field: "issue_date",
            value: "2025-09-14",
            evidence: "Issue Date: 2025-09-14",
            gap: false,
          },
          {
            field: "due_date",
            value: "2025-11-13",
            evidence: "Due Date: 2025-11-13",
            gap: false,
          },
          {
            field: "vendor_name",
            value: "MERIDIAN OFFICE SUPPLIES LLC",
            evidence: "MERIDIAN OFFICE SUPPLIES LLC",
            gap: false,
          },
          {
            field: "total_amount",
            value: "$6,126.45",
            evidence: "Total Due:      $6,126.45",
            gap: false,
          },
        ],
      },
    }));

    expect(await processExtractionJob(v2.id, { llm: llm2 })).toBe("extracted");

    const v2Values = await prisma.extractedValue.findMany({
      where: { documentVersionId: v2.id },
      include: { review: true },
    });
    const byKey = Object.fromEntries(v2Values.map((v) => [v.fieldKey, v]));
    expect(byKey.invoice_number?.review?.carriedOver).toBe(true);
    expect(byKey.due_date?.review).toBeNull();

    // Hallucinated evidence becomes a gap
    const pdf3 = join(uploadDir, "inv-v3.pdf");
    copyFileSync(join(repoRoot, "fixtures/documents/invoice-001.pdf"), pdf3);
    const v3 = await prisma.documentVersion.create({
      data: {
        documentId: doc.id,
        number: 3,
        storagePath: pdf3,
        status: "queued",
      },
    });
    const hallucinating = createFakeLlmClient(async () => ({
      prompt: "h",
      rawResponse: "{}",
      result: {
        fields: [
          {
            field: "invoice_number",
            value: "FAKE",
            evidence: "Totally made up quote",
            gap: false,
          },
        ],
      },
    }));
    await processExtractionJob(v3.id, { llm: hallucinating });
    const gap = await prisma.extractedValue.findFirst({
      where: { documentVersionId: v3.id, fieldKey: "invoice_number" },
    });
    expect(gap?.isGap).toBe(true);
    expect(gap?.gapReason).toBe("evidence_not_in_source");

    // Failure path
    const pdf4 = join(uploadDir, "inv-v4.pdf");
    copyFileSync(join(repoRoot, "fixtures/documents/invoice-001.pdf"), pdf4);
    const v4 = await prisma.documentVersion.create({
      data: {
        documentId: doc.id,
        number: 4,
        storagePath: pdf4,
        status: "queued",
      },
    });
    const boom = createFakeLlmClient(async () => {
      throw new Error("LLM down");
    });
    await expect(processExtractionJob(v4.id, { llm: boom })).rejects.toThrow(
      /LLM down/,
    );
    await markVersionFailed(v4.id, "LLM down");
    const failed = await prisma.documentVersion.findUniqueOrThrow({
      where: { id: v4.id },
    });
    expect(failed.status).toBe("failed");

    // Reconciler re-queues orphaned extracting/queued jobs after flush simulation
    const orphan = await prisma.documentVersion.create({
      data: {
        documentId: doc.id,
        number: 5,
        storagePath: pdfPath,
        status: "extracting",
        lockedAt: new Date(Date.now() - 10 * 60 * 1000),
      },
    });
    const n = await reconcileOrphanedVersions(queue);
    expect(n).toBeGreaterThanOrEqual(1);
    const job = await queue.getJob(`extract-${orphan.id}`);
    expect(job).toBeTruthy();
    void readFileSync;
  }, 180_000);
});
