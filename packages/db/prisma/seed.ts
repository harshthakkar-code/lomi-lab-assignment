import { copyFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createExtractionQueue,
  createRedisConnection,
  enqueueExtraction,
  prisma,
} from "../src/index.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, "../../..");
const fixturesPath = join(repoRoot, "fixtures/documents.json");
const uploadDir = process.env.UPLOAD_DIR ?? join(repoRoot, "data/uploads");

type FixtureVersion = {
  version: number;
  file: string;
};

type FixtureDoc = {
  id: string;
  type: "invoice" | "lease" | "market_report";
  title: string;
  versions: FixtureVersion[];
};

async function main() {
  mkdirSync(uploadDir, { recursive: true });
  const docs = JSON.parse(readFileSync(fixturesPath, "utf8")) as FixtureDoc[];

  const redis = createRedisConnection();
  const queue = createExtractionQueue(redis);

  for (const doc of docs) {
    const v1 = doc.versions.find((v) => v.version === 1);
    if (!v1) continue;

    const sourcePdf = join(repoRoot, "fixtures", v1.file);
    if (!existsSync(sourcePdf)) {
      throw new Error(`Missing fixture PDF: ${sourcePdf}`);
    }

    const storagePath = join(uploadDir, `${doc.id}-v1.pdf`);
    copyFileSync(sourcePdf, storagePath);

    await prisma.document.upsert({
      where: { id: doc.id },
      create: {
        id: doc.id,
        type: doc.type,
        title: doc.title,
      },
      update: {
        type: doc.type,
        title: doc.title,
      },
    });

    let version = await prisma.documentVersion.findUnique({
      where: {
        documentId_number: {
          documentId: doc.id,
          number: 1,
        },
      },
    });

    if (!version) {
      version = await prisma.documentVersion.create({
        data: {
          documentId: doc.id,
          number: 1,
          storagePath,
          status: "queued",
        },
      });
    } else {
      version = await prisma.documentVersion.update({
        where: { id: version.id },
        data: { storagePath },
      });
    }

    if (version.status === "queued" || version.status === "failed") {
      if (version.status === "failed") {
        await prisma.documentVersion.update({
          where: { id: version.id },
          data: { status: "queued", errorMessage: null, lockedAt: null },
        });
      }
      try {
        await enqueueExtraction(queue, version.id);
      } catch {
        // Job may already exist from a previous seed — fine.
      }
    } else if (version.status === "extracting") {
      try {
        await enqueueExtraction(queue, version.id);
      } catch {
        // ignore
      }
    }
  }

  await queue.close();
  await redis.quit();
  await prisma.$disconnect();
  console.log(`Seeded ${docs.length} documents (version 1 only) into ${uploadDir}`);
}

main().catch(async (err) => {
  console.error(err);
  await prisma.$disconnect();
  process.exit(1);
});
