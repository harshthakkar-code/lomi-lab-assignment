import type { DocumentType } from "@doc-review/shared";
import {
  buildExtractionPrompt,
  extractionJsonSchema,
  type LlmExtractionResult,
} from "./prompt.js";

export type LlmClient = {
  modelName: string;
  extract(
    documentType: DocumentType,
    parsedText: string,
  ): Promise<{ prompt: string; result: LlmExtractionResult; rawResponse: string }>;
};

export class MissingLlmKeyError extends Error {
  constructor() {
    super(
      "No LLM API key configured. Set GEMINI_API_KEY (free at aistudio.google.com) or OPENAI_API_KEY.",
    );
    this.name = "MissingLlmKeyError";
  }
}

export function createLlmClient(): LlmClient {
  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  if (geminiKey) {
    return createGeminiClient(
      geminiKey,
      process.env.GEMINI_MODEL?.trim() || "gemini-2.0-flash",
    );
  }
  const openaiKey = process.env.OPENAI_API_KEY?.trim();
  if (openaiKey) {
    return createOpenAiClient(
      openaiKey,
      process.env.OPENAI_MODEL?.trim() || "gpt-4o-mini",
    );
  }
  return {
    modelName: "none",
    async extract() {
      throw new MissingLlmKeyError();
    },
  };
}

function createGeminiClient(apiKey: string, model: string): LlmClient {
  return {
    modelName: model,
    async extract(documentType, parsedText) {
      const prompt = buildExtractionPrompt(documentType, parsedText);
      const schema = extractionJsonSchema(documentType);
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;

      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          generationConfig: {
            responseMimeType: "application/json",
            responseSchema: toGeminiSchema(schema),
            temperature: 0,
          },
        }),
      });

      if (!res.ok) {
        const body = await res.text();
        throw new Error(`Gemini API error ${res.status}: ${body}`);
      }

      const data = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const rawResponse =
        data.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("") ??
        "";
      if (!rawResponse) {
        throw new Error("Gemini returned empty response");
      }
      const result = JSON.parse(rawResponse) as LlmExtractionResult;
      return { prompt, result, rawResponse };
    },
  };
}

function createOpenAiClient(apiKey: string, model: string): LlmClient {
  return {
    modelName: model,
    async extract(documentType, parsedText) {
      const prompt = buildExtractionPrompt(documentType, parsedText);
      const schema = extractionJsonSchema(documentType);

      const res = await fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          temperature: 0,
          messages: [
            {
              role: "system",
              content:
                "You extract structured fields from documents. Respond with JSON only.",
            },
            { role: "user", content: prompt },
          ],
          response_format: {
            type: "json_schema",
            json_schema: {
              name: "extraction",
              strict: true,
              schema,
            },
          },
        }),
      });

      if (!res.ok) {
        const body = await res.text();
        throw new Error(`OpenAI API error ${res.status}: ${body}`);
      }

      const data = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const rawResponse = data.choices?.[0]?.message?.content ?? "";
      if (!rawResponse) {
        throw new Error("OpenAI returned empty response");
      }
      const result = JSON.parse(rawResponse) as LlmExtractionResult;
      return { prompt, result, rawResponse };
    },
  };
}

/** Gemini uses a slightly different schema shape (uppercase types, etc.). */
function toGeminiSchema(schema: Record<string, unknown>): Record<string, unknown> {
  return convertNode(schema);
}

function convertNode(node: unknown): Record<string, unknown> {
  if (!node || typeof node !== "object" || Array.isArray(node)) {
    return {};
  }
  const n = node as Record<string, unknown>;
  const out: Record<string, unknown> = {};

  if (typeof n.type === "string") {
    out.type = (n.type as string).toUpperCase();
  } else if (Array.isArray(n.type)) {
    // Gemini nullable: use nullable flag with primary type
    const types = n.type as string[];
    const nonNull = types.find((t) => t !== "null") ?? "STRING";
    out.type = nonNull.toUpperCase();
    if (types.includes("null")) out.nullable = true;
  }

  if (n.description) out.description = n.description;
  if (n.enum) out.enum = n.enum;
  if (n.required) out.required = n.required;

  if (n.properties && typeof n.properties === "object") {
    const props: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(n.properties as Record<string, unknown>)) {
      props[k] = convertNode(v);
    }
    out.properties = props;
  }

  if (n.items) {
    out.items = convertNode(n.items);
  }

  return out;
}

export function createFakeLlmClient(
  handler: LlmClient["extract"],
  modelName = "fake",
): LlmClient {
  return { modelName, extract: handler };
}
