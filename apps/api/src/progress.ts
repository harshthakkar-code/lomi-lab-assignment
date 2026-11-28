import type { ProgressCounts } from "@doc-review/shared";

type ValueWithReview = {
  isGap: boolean;
  review: {
    decision: "approved" | "corrected";
    carriedOver: boolean;
  } | null;
};

export function computeProgress(values: ValueWithReview[]): ProgressCounts {
  let pending = 0;
  let approved = 0;
  let corrected = 0;
  let carriedOver = 0;
  let gaps = 0;

  for (const v of values) {
    if (v.isGap) gaps += 1;
    if (!v.review) {
      pending += 1;
      continue;
    }
    if (v.review.decision === "approved") approved += 1;
    if (v.review.decision === "corrected") corrected += 1;
    if (v.review.carriedOver) carriedOver += 1;
  }

  return { pending, approved, corrected, carriedOver, gaps };
}
