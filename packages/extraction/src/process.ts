import {
  fieldsFor,
  type DocumentType,
  type FieldType,
  type GapReason,
} from "@doc-review/shared";
import { coerceValue } from "./coerce.js";
import { validateEvidence } from "./evidence.js";
import type { LlmExtractionResult, LlmFieldResult } from "./prompt.js";

export type ProcessedValue = {
  fieldKey: string;
  fieldType: FieldType;
  rawValue: string | null;
  normalizedValue: string | null;
  evidence: string | null;
  evidenceStart: number | null;
  evidenceEnd: number | null;
  evidenceLine: string | null;
  isGap: boolean;
  /** Gap code, plus the model's reason when it gave one (`not_found: …`). */
  gapReason: string | null;
};

/**
 * Turn raw LLM output into validated, coerced field rows.
 * Unknown field keys are ignored. Missing expected fields become not_found gaps.
 * Evidence that does not appear in the source is discarded (gap).
 */
export function processLlmResult(
  documentType: DocumentType,
  parsedText: string,
  llm: LlmExtractionResult,
): ProcessedValue[] {
  const expected = fieldsFor(documentType);
  const byKey = new Map<string, LlmFieldResult>();
  for (const item of llm.fields ?? []) {
    if (!item?.field) continue;
    if (!byKey.has(item.field)) {
      byKey.set(item.field, item);
    }
  }

  return expected.map((def) => {
    const fieldType = def.type;
    const item = byKey.get(def.field);

    if (!item) {
      return gap(def.field, fieldType, "not_found");
    }

    if (item.gap || item.value == null || item.value === "") {
      return gap(def.field, fieldType, "not_found", item.gapReason);
    }

    const match = validateEvidence(parsedText, item.evidence);
    if (!match) {
      return gap(def.field, fieldType, "evidence_not_in_source");
    }

    const coerced = coerceValue(fieldType, item.value);
    if (!coerced.ok) {
      return {
        fieldKey: def.field,
        fieldType,
        rawValue: null,
        normalizedValue: null,
        evidence: match.evidence,
        evidenceStart: match.start,
        evidenceEnd: match.end,
        evidenceLine: match.line,
        isGap: true,
        gapReason: "unparseable",
      };
    }

    return {
      fieldKey: def.field,
      fieldType,
      rawValue: item.value,
      normalizedValue: coerced.normalized,
      evidence: match.evidence,
      evidenceStart: match.start,
      evidenceEnd: match.end,
      evidenceLine: match.line,
      isGap: false,
      gapReason: null,
    };
  });
}

function gap(
  fieldKey: string,
  fieldType: FieldType,
  reason: GapReason,
  detail?: string | null,
): ProcessedValue {
  return {
    fieldKey,
    fieldType,
    rawValue: null,
    normalizedValue: null,
    evidence: null,
    evidenceStart: null,
    evidenceEnd: null,
    evidenceLine: null,
    isGap: true,
    gapReason: withDetail(reason, detail),
  };
}

function withDetail(reason: GapReason, detail?: string | null): string {
  const trimmed = detail?.trim();
  if (!trimmed) return reason;
  return `${reason}: ${trimmed.slice(0, 500)}`;
}
