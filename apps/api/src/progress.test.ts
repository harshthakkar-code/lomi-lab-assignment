import { describe, expect, it } from "vitest";
import { computeProgress } from "./progress.js";

describe("computeProgress", () => {
  it("counts pending, approved, corrected, carried, gaps", () => {
    const p = computeProgress([
      { isGap: false, review: null },
      { isGap: true, review: null },
      {
        isGap: false,
        review: { decision: "approved", carriedOver: true },
      },
      {
        isGap: false,
        review: { decision: "corrected", carriedOver: false },
      },
      {
        isGap: true,
        review: { decision: "corrected", carriedOver: true },
      },
    ]);
    expect(p).toEqual({
      pending: 2,
      approved: 1,
      corrected: 2,
      carriedOver: 2,
      gaps: 2,
    });
  });
});
