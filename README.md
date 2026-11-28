# Document extraction & review

PDF in → LLM extracts structured values with verbatim evidence → a human reviews each value → a revised PDF re-extracts without throwing away reviews whose evidence did not change.

Built as the Lomi Labs senior full-stack take-home.

## How to run

1. Copy env and add an LLM key (Gemini free tier is enough):

```sh
cp .env.example .env
# Get a key at https://aistudio.google.com/ — paste into GEMINI_API_KEY
```

2. Start everything:

```sh
docker compose up --build
```

This brings up Postgres, Redis, migrates, seeds **version 1** of the three fixture documents, then starts the API (`:3001`), worker, and web UI (`:3000`).

3. Open [http://localhost:3000](http://localhost:3000).

### What to click first

1. Wait until the three seeded docs show status `extracted` (polls every 2s while work is in flight).
2. Open **Invoice — Meridian Office Supplies**. Approve a couple of unchanged fields (invoice number, vendor).
3. On that page, **Upload new version** and choose `fixtures/documents/invoice-001.v2.pdf`.
4. After re-extraction: `due_date` and `total_amount` are pending with the previous value beside them; the other three fields are **carried over**. Use the version switcher to open version 1 again — its quotes stay tied to version 1's text.

Without an API key, seeded docs land in `failed` with a clear error and a **Retry** button — that failure path is intentional.

### Local (without Docker for app processes)

```sh
docker compose up postgres redis -d
pnpm install
pnpm db:generate
pnpm --filter @doc-review/db migrate:deploy
pnpm db:seed
pnpm --filter @doc-review/api dev
pnpm --filter @doc-review/worker dev
pnpm --filter @doc-review/web dev
```

## Monorepo layout

```
apps/api          Fastify — upload, read, review, retry. Enqueues only.
apps/worker       BullMQ consumer — claim lock, extract, reconcile.
apps/web          Next.js review UI (poll while queued/extracting).
packages/db       Prisma schema, migrations, seed, queue helpers.
packages/shared   Status enums, field catalog, zod request schemas.
packages/extraction
                  Pure PDF/LLM/evidence/carry-over logic — no I/O to PG/Redis.
fixtures/         Sample PDFs + expected fields (unchanged from the brief).
```

**Why these boundaries:** the graded risk is consistency and evidence, not HTTP framework choice. Keeping extraction pure makes the hallucination defense and carry-over unit-testable without Docker. The worker owns side effects; the API never waits on the LLM.

Task pipeline (`turbo.json`): `build` / `lint` / `test` all `dependsOn: ["^build"]`.

## Schema

- **Document** — stable id, type (`invoice | lease | market_report`), title.
- **DocumentVersion** — numbered PDF, `storagePath`, `parsedText`, status (`queued | extracting | extracted | failed`), `lockedAt` (Postgres claim).
- **ExtractionRun** — prompt + raw LLM response per attempt (debug).
- **ExtractedValue** — one row per expected field for that version. Unique `(versionId, fieldKey)`. Gaps store `value: null` + `gapReason`. The reason keeps the code (`not_found`, `evidence_not_in_source`, `unparseable`) and, when the model gave one, its explanation (`not_found: …`). Evidence is a verbatim slice of **that version's** `parsedText`, with offsets and a snapped source line.
- **Review** — human decision beside an immutable extracted value. Approve or correct (`correctedValue` + optional note). Carry-over copies a review onto the new value and sets `carriedOver` + `carriedFromReviewId`.

Versions are never deleted. Reviewing version N always uses version N's text, even after N+1 exists (`GET /documents/:id?version=N`).

## Redis vs Postgres

| Lives in Postgres | Lives in Redis |
| --- | --- |
| Documents, versions, values, reviews, extraction runs, status, claim lock | BullMQ job payloads (`versionId` only) |

**Consistency when something fails**

1. **Upload** writes the file + `queued` row, enqueues, returns **202**. Never calls the LLM.
2. **Claim** is a conditional `UPDATE` in Postgres (`queued` / `failed` / stale `extracting`). Zero rows → another worker owns it. A newer version whose predecessor is still `queued` or `extracting` is **delayed in Redis** and left `queued` in Postgres, so it does not occupy a worker slot.
3. **Success** writes parsed text, all values (upsert), carry-over reviews, run row, and `extracted` in **one transaction**. Crash mid-flight leaves `extracting`; retry is idempotent.
4. **Already extracted** → job exits without calling the LLM.
5. **Failure** after BullMQ retries → status `failed` + message; `POST /documents/:id/retry` re-queues.
6. **Reconciler** (boot + every 30s) re-enqueues `queued`/`extracting` versions whose Redis job is gone. `FLUSHALL` loses the queue, not the data. Completed values/reviews stay put; mid-flight work becomes completed or visibly retryable — never stuck forever.

## Open decisions

| Decision | Choice | Why |
| --- | --- | --- |
| HTTP framework | Fastify | Thin layer; risk is elsewhere |
| ORM | Prisma | Fast schema + migrations; matches Lomi stack |
| Queue | BullMQ + Redis 7 | Required pattern; durable outcomes still in PG |
| UI | Next.js App Router | Poll every 2s while non-terminal — status changes are seconds, not ms |
| LLM | Gemini free tier (`GEMINI_API_KEY`), OpenAI fallback | Brief allows any structured-output provider; free tier covers the fixtures. Interface is swappable |
| Review model | Values immutable; Review row holds approve/correct | Clear audit trail; UI shows corrected value when present |
| Gaps | Correct allowed; approve rejected | A gap is not “as-is” |
| New version while prior extracting | Accept as `queued`; the job is delayed until the prior version is terminal | Never discard work, and do not hold a worker slot while waiting. Carry-over always sees a finished predecessor |
| “Unchanged” evidence | Snap quote to source line; carry when lines match. Approvals also require matching normalized value | Survives surrounding text shifting (invoice v2); different LLM normalization of same line goes pending |

## API

| Method | Path | Notes |
| --- | --- | --- |
| `POST` | `/documents` | multipart `file` + `type` (+ optional `title`) → 202 |
| `POST` | `/documents/:id/versions` | new PDF → 202 |
| `GET` | `/documents` | list + progress (for the UI) |
| `GET` | `/documents/:id` | detail; `?version=N` optional |
| `GET` | `/documents/:id/progress` | pending / approved / corrected / carriedOver / gaps |
| `POST` | `/values/:id/review` | `{ decision: "approved" }` or `{ decision: "corrected", value, note? }` |
| `POST` | `/documents/:id/retry` | re-queue a `failed` version. `?version=N` selects one; otherwise the latest |

## Tests

```sh
pnpm test
# Integration (Docker required for Testcontainers):
RUN_INTEGRATION=1 pnpm --filter @doc-review/worker test
```

Covered heavily: evidence validation (exact + whitespace-collapsed), gaps (including the model's reason), coercion, invoice-like carry-over, when the previous value is shown, prompt retention on LLM failure, progress counts. Integration suite (when enabled) covers idempotent extract, hallucinated evidence → gap, LLM failure → `failed`, and reconciler re-queue after a missing job.

## What was cut / next

**Cut for time:** in-text quote highlighting, Playwright e2e, second LLM provider beyond Gemini/OpenAI. Version N stays reviewable from the detail page after N+1 exists.

**Next:** object storage for PDFs, SQL-aggregated list progress, higher worker concurrency, auth, OCR for scanned PDFs.

## At 10,000 documents

- Store PDFs in S3/GCS; DB keeps object keys.
- List query aggregates progress in SQL (or a materialized progress column updated in the extract transaction).
- Poll only non-terminal rows (or SSE/websocket).
- Partition extraction runs; cap raw LLM payload retention.
- Horizontal workers behind the same Postgres claim lock; consider per-document queues if one large PDF blocks others.

## Submit notes

- Coding agent session logs: export and upload to a public GitHub Gist (do not commit `.jsonl` into the repo).
- Optional Loom/Cap walkthrough of decisions + the invoice v2 carry-over path.
