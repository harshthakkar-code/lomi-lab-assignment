import { describe, expect, it } from "vitest";
import { processLlmResult } from "./process.js";

const MARKET = `EASTPORT RENTAL MARKET REPORT (EXCERPT)
Reporting Period: Q3 2025
Market Area: Eastport-Harborview Submarket
vacancy rate declined to 4.2%
Average asking rent for a one-bedroom unit reached $1,985 per month,
a year-over-year increase of 3.8%.`;

describe("processLlmResult", () => {
  it("marks omitted fields as not_found", () => {
    const rows = processLlmResult("market_report", MARKET, { fields: [] });
    expect(rows).toHaveLength(6);
    expect(rows.every((r) => r.isGap && r.gapReason === "not_found")).toBe(true);
  });

  it("discards hallucinated evidence and stores a gap", () => {
    const rows = processLlmResult("market_report", MARKET, {
      fields: [
        {
          field: "median_household_income",
          value: "$85,000",
          evidence: "Median household income: $85,000",
          gap: false,
        },
      ],
    });
    const income = rows.find((r) => r.fieldKey === "median_household_income")!;
    expect(income.isGap).toBe(true);
    expect(income.gapReason).toBe("evidence_not_in_source");
    expect(income.rawValue).toBeNull();
  });

  it("marks unparseable values with real quotes as unparseable gaps", () => {
    const rows = processLlmResult("invoice", "Total Due:      $5,230.29", {
      fields: [
        {
          field: "total_amount",
          value: "not-a-number",
          evidence: "Total Due:      $5,230.29",
          gap: false,
        },
      ],
    });
    const total = rows.find((r) => r.fieldKey === "total_amount")!;
    expect(total.isGap).toBe(true);
    expect(total.gapReason).toBe("unparseable");
    expect(total.evidence).toContain("Total Due");
  });

  it("keeps a valid field with evidence and normalized money", () => {
    const rows = processLlmResult("invoice", "Total Due:      $5,230.29", {
      fields: [
        {
          field: "total_amount",
          value: "$5,230.29",
          evidence: "Total Due:      $5,230.29",
          gap: false,
        },
      ],
    });
    const total = rows.find((r) => r.fieldKey === "total_amount")!;
    expect(total.isGap).toBe(false);
    expect(total.normalizedValue).toBe("5230.29");
  });

  it("keeps the model's gap reason with the gap code", () => {
    const rows = processLlmResult("invoice", "Invoice Number: INV-1", {
      fields: [
        {
          field: "due_date",
          value: null,
          evidence: null,
          gap: true,
          gapReason: "No due date is printed on the invoice",
        },
      ],
    });
    const due = rows.find((r) => r.fieldKey === "due_date")!;
    expect(due.isGap).toBe(true);
    expect(due.normalizedValue).toBeNull();
    expect(due.rawValue).toBeNull();
    expect(due.gapReason).toBe(
      "not_found: No due date is printed on the invoice",
    );
  });

  it("ignores unknown field keys from the model", () => {
    const rows = processLlmResult("invoice", "x", {
      fields: [
        {
          field: "made_up_field",
          value: "1",
          evidence: "x",
          gap: false,
        },
      ],
    });
    expect(rows.every((r) => r.fieldKey !== "made_up_field")).toBe(true);
  });
});
