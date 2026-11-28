import { buildApp } from "./app.js";
import { ensureUploadDir } from "./storage.js";

const port = Number(process.env.API_PORT ?? 3001);
const host = process.env.API_HOST ?? "0.0.0.0";

async function main() {
  await ensureUploadDir();
  const { app } = await buildApp();
  await app.listen({ port, host });
  app.log.info(`API listening on ${host}:${port}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
