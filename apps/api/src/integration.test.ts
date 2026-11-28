/**
 * Integration tests against live Postgres + Redis.
 * Skipped unless RUN_INTEGRATION=1 (set in CI / local docker compose).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  createExtractionQueue,
  createRedisConnection,
  prisma,
} from "@doc-review/db";
import { buildApp } from "./app.js";
import type { FastifyInstance } from "fastify";
import type { Redis } from "ioredis";
import type { Queue } from "bullmq";
import type { ExtractionJobData } from "@doc-review/db";

const run = process.env.RUN_INTEGRATION === "1";

describe.skipIf(!run)("API integration", () => {
  let app: FastifyInstance;
  let redis: Redis;
  let queue: Queue<ExtractionJobData>;
  const invoicePdf = readFileSync(
    resolve(process.cwd(), "../../fixtures/documents/invoice-001.pdf"),
  );

  beforeAll(async () => {
    process.env.UPLOAD_DIR = join(process.cwd(), "../../data/uploads-test");
    ({ app, redis, queue } = await buildApp());
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    await queue.close();
    await redis.quit();
    await prisma.$disconnect();
  });

  it("POST /documents returns 202 without waiting for LLM", async () => {
    const form = new FormData();
    form.append(
      "file",
      new Blob([invoicePdf], { type: "application/pdf" }),
      "invoice.pdf",
    );
    form.append("type", "invoice");
    form.append("title", "Integration Invoice");

    const res = await app.inject({
      method: "POST",
      url: "/documents",
      payload: form,
    });

    expect(res.statusCode).toBe(202);
    const body = res.json();
    expect(body.version.status).toBe("queued");

    const detail = await app.inject({
      method: "GET",
      url: `/documents/${body.id}`,
    });
    expect(detail.json().version.status).toBe("queued");
  });

  it("rejects non-PDF uploads", async () => {
    const form = new FormData();
    form.append(
      "file",
      new Blob([Buffer.from("hello")], { type: "text/plain" }),
      "note.txt",
    );
    form.append("type", "invoice");

    const res = await app.inject({
      method: "POST",
      url: "/documents",
      payload: form,
    });
    expect(res.statusCode).toBe(400);
  });

  it("rejects unknown document type", async () => {
    const form = new FormData();
    form.append(
      "file",
      new Blob([invoicePdf], { type: "application/pdf" }),
      "invoice.pdf",
    );
    form.append("type", "receipt");

    const res = await app.inject({
      method: "POST",
      url: "/documents",
      payload: form,
    });
    expect(res.statusCode).toBe(400);
  });

  it("returns 404 for unknown document", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/documents/does-not-exist",
    });
    expect(res.statusCode).toBe(404);
  });
});
