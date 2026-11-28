import { afterEach, describe, expect, it, vi } from "vitest";
import {
  LlmExtractError,
  MissingLlmKeyError,
  createLlmClient,
} from "./llm.js";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("createLlmClient failures", () => {
  it("stores the prompt when no API key is configured", async () => {
    vi.stubEnv("GEMINI_API_KEY", "");
    vi.stubEnv("OPENAI_API_KEY", "");
    const client = createLlmClient();
    const err = await client
      .extract("invoice", "Invoice Number: INV-1")
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(MissingLlmKeyError);
    expect(err).toBeInstanceOf(LlmExtractError);
    expect((err as LlmExtractError).prompt).toContain("Invoice Number: INV-1");
  });

  it("stores the prompt and response body when Gemini rejects the call", async () => {
    vi.stubEnv("GEMINI_API_KEY", "test-key");
    vi.stubEnv("OPENAI_API_KEY", "");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("upstream down", { status: 503 })),
    );
    const client = createLlmClient();
    const err = await client
      .extract("invoice", "Total Due: $1.00")
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LlmExtractError);
    expect((err as LlmExtractError).prompt).toContain("Total Due: $1.00");
    expect((err as LlmExtractError).message).toContain("503");
    expect((err as LlmExtractError).rawResponse).toContain("upstream down");
  });

  it("stores the prompt and raw text when Gemini returns invalid JSON", async () => {
    vi.stubEnv("GEMINI_API_KEY", "test-key");
    vi.stubEnv("OPENAI_API_KEY", "");
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              candidates: [{ content: { parts: [{ text: "not-json" }] } }],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          ),
      ),
    );
    const client = createLlmClient();
    const err = await client
      .extract("invoice", "Total Due: $1.00")
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LlmExtractError);
    expect((err as LlmExtractError).prompt).toContain("Total Due: $1.00");
    expect((err as LlmExtractError).rawResponse).toBe("not-json");
    expect((err as LlmExtractError).message).toContain("invalid JSON");
  });
});
