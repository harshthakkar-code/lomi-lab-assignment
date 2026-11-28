import { describe, expect, it } from "vitest";
import { carryOver } from "@doc-review/extraction";

/**
 * Lightweight regression for the invoice v1→v2 carry-over expectation
 * that the worker applies inside its transaction.
 */
describe("worker carry-over expectation (invoice)", () => {
  it("carries three unchanged fields and leaves two pending", () => {
    const prev = [
      {
        fieldKey: "invoice_number",
        normalizedValue: "INV-2025-0847",
        evidenceLine: "Invoice Number: INV-2025-0847",
        isGap: false,
        review: {
          id: "1",
          decision: "approved" as const,
          correctedValue: null,
          note: null,
        },
      },
      {
        fieldKey: "issue_date",
        normalizedValue: "2025-09-14",
        evidenceLine: "Issue Date: 2025-09-14",
        isGap: false,
        review: {
          id: "2",
          decision: "approved" as const,
          correctedValue: null,
          note: null,
        },
      },
      {
        fieldKey: "due_date",
        normalizedValue: "2025-10-14",
        evidenceLine: "Due Date: 2025-10-14",
        isGap: false,
        review: {
          id: "3",
          decision: "approved" as const,
          correctedValue: null,
          note: null,
        },
      },
      {
        fieldKey: "vendor_name",
        normalizedValue: "MERIDIAN OFFICE SUPPLIES LLC",
        evidenceLine: "MERIDIAN OFFICE SUPPLIES LLC",
        isGap: false,
        review: {
          id: "4",
          decision: "approved" as const,
          correctedValue: null,
          note: null,
        },
      },
      {
        fieldKey: "total_amount",
        normalizedValue: "5230.29",
        evidenceLine: "Total Due:      $5,230.29",
        isGap: false,
        review: {
          id: "5",
          decision: "approved" as const,
          correctedValue: null,
          note: null,
        },
      },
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
    const pending = decisions.filter((d) => d.action === "pending").map((d) => d.fieldKey);
    const carried = decisions.filter((d) => d.action === "carry").map((d) => d.fieldKey);
    expect(carried.sort()).toEqual(
      ["invoice_number", "issue_date", "vendor_name"].sort(),
    );
    expect(pending.sort()).toEqual(["due_date", "total_amount"].sort());
  });
});
