import { describe, expect, it } from "vitest";
import { coerceValue } from "./coerce.js";

describe("coerceValue", () => {
  it("normalizes money", () => {
    expect(coerceValue("money", "$5,230.29")).toEqual({
      ok: true,
      normalized: "5230.29",
    });
  });

  it("normalizes named dates", () => {
    expect(coerceValue("date", "March 1, 2025")).toEqual({
      ok: true,
      normalized: "2025-03-01",
    });
  });

  it("normalizes percent", () => {
    expect(coerceValue("percent", "4.2%")).toEqual({
      ok: true,
      normalized: "4.2",
    });
  });

  it("fails unparseable money", () => {
    expect(coerceValue("money", "abc").ok).toBe(false);
  });
});
