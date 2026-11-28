export type CarryField = {
  fieldKey: string;
  normalizedValue: string | null;
  evidenceLine: string | null;
  isGap: boolean;
  review: {
    id: string;
    decision: "approved" | "corrected";
    correctedValue: string | null;
    note: string | null;
  } | null;
};

export type CarryDecision =
  | {
      fieldKey: string;
      action: "carry";
      fromReviewId: string;
      decision: "approved" | "corrected";
      correctedValue: string | null;
      note: string | null;
    }
  | {
      fieldKey: string;
      action: "pending";
      previous: CarryField | null;
    };

/**
 * Carry a review forward when the snapped evidence line is unchanged.
 * Approvals also require the normalized value to match.
 * Corrections carry on a matching line (including gap→gap).
 */
export function carryOver(
  previousFields: CarryField[],
  nextFields: Array<{
    fieldKey: string;
    normalizedValue: string | null;
    evidenceLine: string | null;
    isGap: boolean;
  }>,
): CarryDecision[] {
  const prevByKey = new Map(previousFields.map((f) => [f.fieldKey, f]));

  return nextFields.map((next) => {
    const prev = prevByKey.get(next.fieldKey) ?? null;
    if (!prev?.review) {
      return { fieldKey: next.fieldKey, action: "pending", previous: prev };
    }

    const lineMatch =
      !!prev.evidenceLine &&
      !!next.evidenceLine &&
      prev.evidenceLine === next.evidenceLine;

    // Gap with no evidence line: still allow carry for corrections on gap→gap
    // when both are gaps and neither has a line (or both lines empty/equal).
    const bothGapsNoLine =
      prev.isGap &&
      next.isGap &&
      !prev.evidenceLine &&
      !next.evidenceLine;

    const evidenceUnchanged = lineMatch || bothGapsNoLine;

    if (!evidenceUnchanged) {
      return { fieldKey: next.fieldKey, action: "pending", previous: prev };
    }

    if (prev.review.decision === "approved") {
      if (
        !prev.isGap &&
        !next.isGap &&
        prev.normalizedValue === next.normalizedValue
      ) {
        return {
          fieldKey: next.fieldKey,
          action: "carry",
          fromReviewId: prev.review.id,
          decision: "approved",
          correctedValue: null,
          note: prev.review.note,
        };
      }
      return { fieldKey: next.fieldKey, action: "pending", previous: prev };
    }

    // corrected — carry on matching evidence line
    return {
      fieldKey: next.fieldKey,
      action: "carry",
      fromReviewId: prev.review.id,
      decision: "corrected",
      correctedValue: prev.review.correctedValue,
      note: prev.review.note,
    };
  });
}
