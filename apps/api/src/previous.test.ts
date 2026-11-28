import { describe, expect, it } from "vitest";
import { shouldShowPrevious } from "./previous.js";

const same = {
  evidenceLine: "Invoice Number: INV-2025-0847",
  normalizedValue: "INV-2025-0847",
  isGap: false,
};

describe("shouldShowPrevious", () => {
  it("shows the previous review when the source line changed", () => {
    expect(
      shouldShowPrevious(
        {
          evidenceLine: "Due Date: 2025-11-13",
          normalizedValue: "2025-11-13",
          isGap: false,
          review: null,
        },
        {
          evidenceLine: "Due Date: 2025-10-14",
          normalizedValue: "2025-10-14",
          isGap: false,
        },
      ),
    ).toBe(true);
  });

  it("shows the previous review when only the snapped line changed", () => {
    expect(
      shouldShowPrevious(
        {
          evidenceLine: "Issued on 2025-09-14 in the revision note",
          normalizedValue: "2025-09-14",
          isGap: false,
          review: null,
        },
        {
          evidenceLine: "Issue Date: 2025-09-14",
          normalizedValue: "2025-09-14",
          isGap: false,
        },
      ),
    ).toBe(true);
  });

  it("hides the previous value when the review was carried over", () => {
    expect(
      shouldShowPrevious(
        { ...same, review: { carriedOver: true } },
        same,
      ),
    ).toBe(false);
  });

  it("hides the previous value when the line and value are unchanged", () => {
    expect(shouldShowPrevious({ ...same, review: null }, same)).toBe(false);
  });

  it("shows the previous value when the line matches but the normalized value does not", () => {
    expect(
      shouldShowPrevious(
        { ...same, normalizedValue: "INV-OTHER", review: null },
        same,
      ),
    ).toBe(true);
  });

  it("returns false when there is no previous version", () => {
    expect(shouldShowPrevious({ ...same, review: null }, null)).toBe(false);
  });
});
