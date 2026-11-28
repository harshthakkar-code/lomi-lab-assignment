import { describe, expect, it } from "vitest";
import { carryOver, type CarryField } from "./carry.js";

function field(
  partial: Partial<CarryField> & { fieldKey: string },
): CarryField {
  return {
    normalizedValue: null,
    evidenceLine: null,
    isGap: false,
    review: null,
    ...partial,
  };
}

describe("carryOver", () => {
  it("carries an approval when line and normalized value match", () => {
    const prev = [
      field({
        fieldKey: "invoice_number",
        normalizedValue: "INV-2025-0847",
        evidenceLine: "Invoice Number: INV-2025-0847",
        review: {
          id: "r1",
          decision: "approved",
          correctedValue: null,
          note: null,
        },
      }),
    ];
    const next = [
      {
        fieldKey: "invoice_number",
        normalizedValue: "INV-2025-0847",
        evidenceLine: "Invoice Number: INV-2025-0847",
        isGap: false,
      },
    ];
    const d = carryOver(prev, next);
    expect(d[0]).toMatchObject({ action: "carry", decision: "approved" });
  });

  it("does not carry approval when normalized value differs", () => {
    const prev = [
      field({
        fieldKey: "total_amount",
        normalizedValue: "5230.29",
        evidenceLine: "Total Due:      $5,230.29",
        review: {
          id: "r1",
          decision: "approved",
          correctedValue: null,
          note: null,
        },
      }),
    ];
    const next = [
      {
        fieldKey: "total_amount",
        normalizedValue: "5230.30",
        evidenceLine: "Total Due:      $5,230.29",
        isGap: false,
      },
    ];
    expect(carryOver(prev, next)[0]?.action).toBe("pending");
  });

  it("leaves changed evidence pending with previous context", () => {
    const prev = [
      field({
        fieldKey: "due_date",
        normalizedValue: "2025-10-14",
        evidenceLine: "Due Date: 2025-10-14",
        review: {
          id: "r1",
          decision: "approved",
          correctedValue: null,
          note: null,
        },
      }),
    ];
    const next = [
      {
        fieldKey: "due_date",
        normalizedValue: "2025-11-13",
        evidenceLine: "Due Date: 2025-11-13",
        isGap: false,
      },
    ];
    const d = carryOver(prev, next)[0]!;
    expect(d.action).toBe("pending");
    if (d.action === "pending") {
      expect(d.previous?.normalizedValue).toBe("2025-10-14");
    }
  });

  it("carries a correction on matching line including gap→gap", () => {
    const prev = [
      field({
        fieldKey: "median_household_income",
        isGap: true,
        review: {
          id: "r2",
          decision: "corrected",
          correctedValue: "75000",
          note: "from census",
        },
      }),
    ];
    const next = [
      {
        fieldKey: "median_household_income",
        normalizedValue: null,
        evidenceLine: null,
        isGap: true,
      },
    ];
    const d = carryOver(prev, next)[0]!;
    expect(d).toMatchObject({
      action: "carry",
      decision: "corrected",
      correctedValue: "75000",
    });
  });

  it("keeps pending when value becomes a gap", () => {
    const prev = [
      field({
        fieldKey: "vendor_name",
        normalizedValue: "Meridian",
        evidenceLine: "MERIDIAN OFFICE SUPPLIES LLC",
        review: {
          id: "r1",
          decision: "approved",
          correctedValue: null,
          note: null,
        },
      }),
    ];
    const next = [
      {
        fieldKey: "vendor_name",
        normalizedValue: null,
        evidenceLine: null,
        isGap: true,
      },
    ];
    const d = carryOver(prev, next)[0]!;
    expect(d.action).toBe("pending");
    if (d.action === "pending") {
      expect(d.previous?.review?.decision).toBe("approved");
    }
  });

  it("yields no carry when there is no previous extracted version", () => {
    const next = [
      {
        fieldKey: "invoice_number",
        normalizedValue: "INV-1",
        evidenceLine: "Invoice Number: INV-1",
        isGap: false,
      },
    ];
    expect(carryOver([], next)[0]?.action).toBe("pending");
  });

  it("invoice-like: only changed lines stay pending", () => {
    const prev = [
      field({
        fieldKey: "invoice_number",
        normalizedValue: "INV-2025-0847",
        evidenceLine: "Invoice Number: INV-2025-0847",
        review: { id: "a", decision: "approved", correctedValue: null, note: null },
      }),
      field({
        fieldKey: "issue_date",
        normalizedValue: "2025-09-14",
        evidenceLine: "Issue Date: 2025-09-14",
        review: { id: "b", decision: "approved", correctedValue: null, note: null },
      }),
      field({
        fieldKey: "due_date",
        normalizedValue: "2025-10-14",
        evidenceLine: "Due Date: 2025-10-14",
        review: { id: "c", decision: "approved", correctedValue: null, note: null },
      }),
      field({
        fieldKey: "vendor_name",
        normalizedValue: "MERIDIAN OFFICE SUPPLIES LLC",
        evidenceLine: "MERIDIAN OFFICE SUPPLIES LLC",
        review: { id: "d", decision: "approved", correctedValue: null, note: null },
      }),
      field({
        fieldKey: "total_amount",
        normalizedValue: "5230.29",
        evidenceLine: "Total Due:      $5,230.29",
        review: { id: "e", decision: "approved", correctedValue: null, note: null },
      }),
    ];
    const next = [
      {
        fieldKey: "invoice_number",
        normalizedValue: "INV-2025-0847",
        evidenceLine: "Invoice Number: INV-2025-0847",
        isGap: false,
      },
      {
        fieldKey: "issue_date",
        normalizedValue: "2025-09-14",
        evidenceLine: "Issue Date: 2025-09-14",
        isGap: false,
      },
      {
        fieldKey: "due_date",
        normalizedValue: "2025-11-13",
        evidenceLine: "Due Date: 2025-11-13",
        isGap: false,
      },
      {
        fieldKey: "vendor_name",
        normalizedValue: "MERIDIAN OFFICE SUPPLIES LLC",
        evidenceLine: "MERIDIAN OFFICE SUPPLIES LLC",
        isGap: false,
      },
      {
        fieldKey: "total_amount",
        normalizedValue: "6126.45",
        evidenceLine: "Total Due:      $6,126.45",
        isGap: false,
      },
    ];
    const decisions = carryOver(prev, next);
    const byKey = Object.fromEntries(decisions.map((d) => [d.fieldKey, d.action]));
    expect(byKey.invoice_number).toBe("carry");
    expect(byKey.issue_date).toBe("carry");
    expect(byKey.vendor_name).toBe("carry");
    expect(byKey.due_date).toBe("pending");
    expect(byKey.total_amount).toBe("pending");
  });
});
