import { describe, expect, it } from "vitest";
import { snapToLine, validateEvidence } from "./evidence.js";

const INVOICE_V1 = `MERIDIAN OFFICE SUPPLIES LLC
Invoice Number: INV-2025-0847
Issue Date: 2025-09-14
Due Date: 2025-10-14
Total Due:      $5,230.29`;

describe("validateEvidence", () => {
  it("keeps an exact quote and offsets", () => {
    const m = validateEvidence(INVOICE_V1, "INV-2025-0847");
    expect(m).not.toBeNull();
    expect(m!.evidence).toBe("INV-2025-0847");
    expect(INVOICE_V1.slice(m!.start, m!.end)).toBe("INV-2025-0847");
    expect(m!.line).toContain("Invoice Number");
  });

  it("snaps whitespace-collapsed quotes to the original slice", () => {
    const text = "Total Due:      $5,230.29";
    const m = validateEvidence(text, "Total Due: $5,230.29");
    expect(m).not.toBeNull();
    expect(m!.evidence).toBe("Total Due:      $5,230.29");
  });

  it("returns null when the quote is absent", () => {
    expect(validateEvidence(INVOICE_V1, "this is not in the doc")).toBeNull();
  });

  it("rejects empty quotes", () => {
    expect(validateEvidence(INVOICE_V1, "   ")).toBeNull();
    expect(validateEvidence(INVOICE_V1, null)).toBeNull();
  });
});

describe("snapToLine", () => {
  it("returns the full source line", () => {
    const start = INVOICE_V1.indexOf("INV-2025-0847");
    const line = snapToLine(INVOICE_V1, start, start + 13);
    expect(line).toBe("Invoice Number: INV-2025-0847");
  });
});
