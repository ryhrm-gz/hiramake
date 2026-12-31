import { DateTime, Option } from "effect";
import {
  type UsageLimitHit,
  type UsageWindow,
  type UsageWindowKind,
  UsageWindowKinds,
  usageWindowFor,
} from "@hiramake/protocol";

/** Maps Claude SDK `rateLimitType` / `rate_limit_type` values to our window kinds. */
export const claudeRateLimitWindow = (rateLimitType: string | undefined): UsageWindowKind | null => {
  if (rateLimitType === "five_hour") return "fiveHour";
  if (rateLimitType !== undefined && rateLimitType.startsWith("seven_day")) return "weekly";
  return null;
};

/** Converts a unix timestamp (seconds or milliseconds) into an ISO string, or null when absent or invalid. */
export const unixTimestampIso = (value: number | undefined): string | null => {
  if (value === undefined || !Number.isFinite(value) || value <= 0) return null;
  const ms = value < 1e12 ? value * 1000 : value;
  return Option.getOrNull(Option.map(DateTime.make(ms), DateTime.formatIso));
};

/**
 * Resettable provider plan/quota limit patterns (aligned with Claude SDK's `USAGE_LIMIT_ERROR_PREFIXES` and
 * Antigravity quota errors). Deliberately excludes non-resettable admin/seat blocks, disk quota errors, and
 * unrelated per-minute or third-party API rate limits.
 */
const USAGE_LIMIT_ERROR =
  /you['’]ve (?:hit|reached) your\b|you['’]re out of (?:usage credits|extra usage)|resource_exhausted|exhausted your capacity|your quota (?:will reset|has been exceeded|is exhausted)|model quota (?:exceeded|exhausted)/i;

export const looksLikeUsageLimitError = (error: string | undefined): boolean =>
  error !== undefined && USAGE_LIMIT_ERROR.test(error);

/** Sorts reset timestamps with unknown (`null`) treated as latest (`Infinity`). */
export const resetTime = (resetsAt: string | null): number => (resetsAt === null ? Infinity : Date.parse(resetsAt));

const ISO_TIMESTAMP = /\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})\b/g;

/** Extracts the latest future ISO-8601 timestamp from an error message, ignoring past log timestamps. */
export const parseResetTimestampFromError = (error: string | undefined, nowMs: number): string | null => {
  if (error === undefined) return null;
  let latest: { readonly ms: number; readonly iso: string } | null = null;
  for (const [raw] of error.matchAll(ISO_TIMESTAMP)) {
    const parsed = DateTime.make(raw);
    if (Option.isNone(parsed)) continue;
    const ms = DateTime.toEpochMillis(parsed.value);
    if (ms > nowMs && (latest === null || ms > latest.ms)) {
      latest = { ms, iso: DateTime.formatIso(parsed.value) };
    }
  }
  return latest?.iso ?? null;
};

/**
 * Finds the exhausted window (`usedPercent >= 100`) that applies to `model`, preferring the one that resets last
 * (since nothing can proceed before the latest exhausted window resets).
 */
export const exhaustedWindowFor = (
  windows: ReadonlyArray<UsageWindow>,
  model: string | null,
): UsageLimitHit | undefined =>
  UsageWindowKinds.flatMap((kind) => {
    const found = usageWindowFor(windows, kind, model);
    return found !== undefined && found.usedPercent >= 100 ? [{ window: kind, resetsAt: found.resetsAt }] : [];
  }).toSorted((a, b) => resetTime(b.resetsAt) - resetTime(a.resetsAt))[0];
