import { type Language } from "@hiramake/i18n";
import type { UsageWindowKind } from "@hiramake/protocol";
import { t } from "../../../services/AppLanguage";

/** A window of the user's plan, as it is named in a sentence. */
export const usageWindowName = (window: UsageWindowKind, language?: Language): string =>
  t(language)(window === "fiveHour" ? "usageStop.fiveHour" : "usageStop.weekly");

/**
 * How long it is until `until`, in its two largest units at most, rounded up to a minute, as the app tells it of the
 * same window (`Usage.swift`). Null once that is over.
 */
export const timeUntil = (until: string, now: string, language?: Language): string | null => {
  const minutes = Math.ceil((Date.parse(until) - Date.parse(now)) / 60_000);
  if (!(minutes > 0)) return null;
  const tr = t(language);
  const units = { days: Math.floor(minutes / 1440), hours: Math.floor(minutes / 60) % 24, minutes: minutes % 60 };
  if (units.days > 0) return units.hours > 0 ? tr("usageStop.daysHours", units) : tr("usageStop.days", units);
  if (units.hours > 0) return units.minutes > 0 ? tr("usageStop.hoursMinutes", units) : tr("usageStop.hours", units);
  return tr("usageStop.minutes", units);
};

/** When what a limit paused goes on, or if it does not by itself, when the limit starts over. Null if that is not known. */
export const resetDetail = (
  { resetsAt, resumes }: { readonly resetsAt: string | null; readonly resumes: boolean },
  now: string | null,
  language?: Language,
): string | null => {
  const tr = t(language);
  const duration = resetsAt === null || now === null ? null : timeUntil(resetsAt, now, language);
  if (duration === null) return resumes ? tr("usageStop.resumesLater") : null;
  return tr(resumes ? "usageStop.resumesIn" : "usageStop.resetsIn", { duration });
};
