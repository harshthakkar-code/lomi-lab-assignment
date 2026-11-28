import type { FieldType } from "@doc-review/shared";

export type CoerceResult =
  | { ok: true; normalized: string }
  | { ok: false; reason: "unparseable" };

export function coerceValue(
  fieldType: FieldType,
  raw: string | null | undefined,
): CoerceResult {
  if (raw == null || !String(raw).trim()) {
    return { ok: false, reason: "unparseable" };
  }
  const s = String(raw).trim();

  switch (fieldType) {
    case "string":
      return { ok: true, normalized: s };
    case "number":
      return coerceNumber(s);
    case "money":
      return coerceMoney(s);
    case "percent":
      return coercePercent(s);
    case "date":
      return coerceDate(s);
    default:
      return { ok: true, normalized: s };
  }
}

function coerceNumber(s: string): CoerceResult {
  const cleaned = s.replace(/,/g, "").match(/-?\d+(?:\.\d+)?/);
  if (!cleaned) return { ok: false, reason: "unparseable" };
  const n = Number(cleaned[0]);
  if (!Number.isFinite(n)) return { ok: false, reason: "unparseable" };
  return { ok: true, normalized: String(n) };
}

function coerceMoney(s: string): CoerceResult {
  const cleaned = s.replace(/[$,\s]/g, "").replace(/USD/i, "");
  const m = cleaned.match(/-?\d+(?:\.\d+)?/);
  if (!m) return { ok: false, reason: "unparseable" };
  const n = Number(m[0]);
  if (!Number.isFinite(n)) return { ok: false, reason: "unparseable" };
  return { ok: true, normalized: n.toFixed(2) };
}

function coercePercent(s: string): CoerceResult {
  const cleaned = s.replace(/%/g, "").replace(/,/g, "").trim();
  const m = cleaned.match(/-?\d+(?:\.\d+)?/);
  if (!m) return { ok: false, reason: "unparseable" };
  const n = Number(m[0]);
  if (!Number.isFinite(n)) return { ok: false, reason: "unparseable" };
  return { ok: true, normalized: String(n) };
}

function coerceDate(s: string): CoerceResult {
  // Prefer ISO-like YYYY-MM-DD
  const iso = s.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (iso) {
    return { ok: true, normalized: `${iso[1]}-${iso[2]}-${iso[3]}` };
  }

  // Month name forms: March 1, 2025 / Mar 1 2025
  const named = s.match(
    /\b(January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)\s+(\d{1,2}),?\s+(\d{4})\b/i,
  );
  if (named) {
    const month = monthIndex(named[1]!);
    if (month >= 0) {
      const day = named[2]!.padStart(2, "0");
      const year = named[3]!;
      return { ok: true, normalized: `${year}-${String(month + 1).padStart(2, "0")}-${day}` };
    }
  }

  // MM/DD/YYYY
  const us = s.match(/\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/);
  if (us) {
    return {
      ok: true,
      normalized: `${us[3]}-${us[1]!.padStart(2, "0")}-${us[2]!.padStart(2, "0")}`,
    };
  }

  return { ok: false, reason: "unparseable" };
}

function monthIndex(name: string): number {
  const map: Record<string, number> = {
    january: 0,
    jan: 0,
    february: 1,
    feb: 1,
    march: 2,
    mar: 2,
    april: 3,
    apr: 3,
    may: 4,
    june: 5,
    jun: 5,
    july: 6,
    jul: 6,
    august: 7,
    aug: 7,
    september: 8,
    sep: 8,
    sept: 8,
    october: 9,
    oct: 9,
    november: 10,
    nov: 10,
    december: 11,
    dec: 11,
  };
  return map[name.toLowerCase()] ?? -1;
}
