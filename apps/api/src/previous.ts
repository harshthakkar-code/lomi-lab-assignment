export type PreviousComparable = {
  evidenceLine: string | null;
  normalizedValue: string | null;
  isGap: boolean;
};

export type CurrentComparable = PreviousComparable & {
  review: { carriedOver: boolean } | null;
};

function lineOf(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

/**
 * Show the previous value when this field was not carried forward and the
 * snapped source line, normalized value, or gap flag differs.
 * Carry-over uses the same line comparison, so a line change with an
 * identical quote still shows the previous review.
 */
export function shouldShowPrevious(
  current: CurrentComparable,
  previous: PreviousComparable | null,
): boolean {
  if (!previous) return false;
  if (current.review?.carriedOver) return false;
  return (
    lineOf(previous.evidenceLine) !== lineOf(current.evidenceLine) ||
    (previous.normalizedValue ?? null) !== (current.normalizedValue ?? null) ||
    previous.isGap !== current.isGap
  );
}
