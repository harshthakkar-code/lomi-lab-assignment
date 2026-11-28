export const VERSION_STATUSES = [
  "queued",
  "extracting",
  "extracted",
  "failed",
] as const;

export type VersionStatus = (typeof VERSION_STATUSES)[number];

export const REVIEW_DECISIONS = ["approved", "corrected"] as const;
export type ReviewDecision = (typeof REVIEW_DECISIONS)[number];

export const GAP_REASONS = [
  "not_found",
  "evidence_not_in_source",
  "unparseable",
] as const;
export type GapReason = (typeof GAP_REASONS)[number];

export const EXTRACTION_QUEUE = "extraction";
export const LOCK_STALE_MS = 2 * 60 * 1000;
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
