import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";

export function uploadDir(): string {
  return process.env.UPLOAD_DIR ?? "/data/uploads";
}

export async function ensureUploadDir(): Promise<string> {
  const dir = uploadDir();
  await mkdir(dir, { recursive: true });
  return dir;
}

export async function savePdf(
  buffer: Buffer,
  documentId: string,
  versionNumber: number,
): Promise<string> {
  const dir = await ensureUploadDir();
  const path = join(dir, `${documentId}-v${versionNumber}-${randomUUID()}.pdf`);
  await writeFile(path, buffer);
  return path;
}

export function isPdf(buffer: Buffer, filename?: string): boolean {
  if (buffer.length < 5) return false;
  const magic = buffer.subarray(0, 5).toString("utf8");
  if (magic !== "%PDF-") return false;
  if (filename && !filename.toLowerCase().endsWith(".pdf")) return false;
  return true;
}
