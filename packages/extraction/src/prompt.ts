import { fieldsFor, type DocumentType } from "@doc-review/shared";

export function buildExtractionPrompt(
  documentType: DocumentType,
  parsedText: string,
): string {
  const fields = fieldsFor(documentType);
  const fieldList = fields
    .map((f) => `- ${f.field} (${f.type})`)
    .join("\n");

  return `You extract structured fields from a ${documentType.replace("_", " ")} document.

Rules:
1. For each field below, return either a found value OR mark it as a gap.
2. When found, you MUST include evidence: an exact verbatim substring copied from the document text. Do not paraphrase, normalize, or clean the quote.
3. Never guess. If a field is not clearly present, set gap=true with a short reason.
4. Return JSON only matching the schema. Include every listed field exactly once. Do not invent extra fields.

Fields:
${fieldList}

Document text:
---
${parsedText}
---`;
}

export type LlmFieldResult = {
  field: string;
  value: string | null;
  evidence: string | null;
  gap: boolean;
  gapReason?: string | null;
};

export type LlmExtractionResult = {
  fields: LlmFieldResult[];
};

export function extractionJsonSchema(documentType: DocumentType) {
  const fields = fieldsFor(documentType);
  return {
    type: "object",
    properties: {
      fields: {
        type: "array",
        items: {
          type: "object",
          properties: {
            field: {
              type: "string",
              enum: fields.map((f) => f.field),
            },
            value: { type: ["string", "null"] },
            evidence: { type: ["string", "null"] },
            gap: { type: "boolean" },
            gapReason: { type: ["string", "null"] },
          },
          required: ["field", "value", "evidence", "gap"],
          additionalProperties: false,
        },
      },
    },
    required: ["fields"],
    additionalProperties: false,
  };
}
