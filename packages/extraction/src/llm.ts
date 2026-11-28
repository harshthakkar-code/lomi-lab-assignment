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

/** LLM call failed after the prompt was built. The prompt is kept for the run log. */
export class LlmExtractError extends Error {
  readonly prompt: string;
  readonly rawResponse?: string;

  constructor(message: string, prompt: string, rawResponse?: string) {
    super(message);
    this.name = "LlmExtractError";
    this.prompt = prompt;
    this.rawResponse = rawResponse;
  }
}

export class MissingLlmKeyError extends LlmExtractError {
  constructor(prompt = "(failed before prompt)") {
    super(
      "No LLM API key configured. Set GEMINI_API_KEY (free at aistudio.google.com) or OPENAI_API_KEY.",
      prompt,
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
    async extract(documentType, parsedText) {
      throw new MissingLlmKeyError(
        buildExtractionPrompt(documentType, parsedText),
      );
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

      const res = await requestModel(
        "Gemini",
        prompt,
        url,
        {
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
        },
      );

      const data = await readJson<{
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      }>(res, prompt, "Gemini");
      const rawResponse =
        data.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("") ??
        "";
      if (!rawResponse) {
        throw new LlmExtractError("Gemini returned empty response", prompt);
      }
      const result = parseStructuredJson(rawResponse, prompt, "Gemini");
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

      const res = await requestModel(
        "OpenAI",
        prompt,
        "https://api.openai.com/v1/chat/completions",
        {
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
        },
      );

      const data = await readJson<{
        choices?: Array<{ message?: { content?: string } }>;
      }>(res, prompt, "OpenAI");
      const rawResponse = data.choices?.[0]?.message?.content ?? "";
      if (!rawResponse) {
        throw new LlmExtractError("OpenAI returned empty response", prompt);
      }
      const result = parseStructuredJson(rawResponse, prompt, "OpenAI");
      return { prompt, result, rawResponse };
    },
  };
}

async function requestModel(
  provider: string,
  prompt: string,
  url: string,
  init: RequestInit,
): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(url, init);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new LlmExtractError(`${provider} request failed: ${detail}`, prompt);
  }
  if (!res.ok) {
    const body = await res.text();
    throw new LlmExtractError(
      `${provider} API error ${res.status}: ${body}`,
      prompt,
      body,
    );
  }
  return res;
}

async function readJson<T>(
  res: Response,
  prompt: string,
  provider: string,
): Promise<T> {
  try {
    return (await res.json()) as T;
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new LlmExtractError(
      `${provider} returned an unreadable body: ${detail}`,
      prompt,
    );
  }
}

function parseStructuredJson(
  raw: string,
  prompt: string,
  provider: string,
): LlmExtractionResult {
  try {
    return JSON.parse(raw) as LlmExtractionResult;
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new LlmExtractError(
      `${provider} returned invalid JSON: ${detail}`,
      prompt,
      raw,
    );
  }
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
