import { DateTime } from "effect";
import { type Language, localeTag } from "@hiramake/i18n";
import { currentLanguage, t } from "../../../services/AppLanguage";

const dayFormats = new Map<Language, Intl.DateTimeFormat>();
const dayFormatFor = (language: Language): Intl.DateTimeFormat => {
  let format = dayFormats.get(language);
  if (format === undefined) {
    format = new Intl.DateTimeFormat(localeTag(language), { month: "numeric", day: "numeric" });
    dayFormats.set(language, format);
  }
  return format;
};

const DAY = 24 * 60 * 60_000;

const startOfDay = (at: string): number =>
  DateTime.toEpochMillis(DateTime.startOf(DateTime.makeZonedUnsafe(at, { timeZone: DateTime.zoneMakeLocal() }), "day"));

/** How many days of the user's calendar lie between the two: 0 on the same day, 1 on the day before `now`. */
export const daysBefore = (at: string, now: string): number =>
  // Rounded, as a day on which the clocks change is an hour longer or shorter.
  Math.round((startOfDay(now) - startOfDay(at)) / DAY);

/**
 * How long before `now` something was, such as `12 min ago` / `12 分前`, or its day once that is a week ago. From 24
 * hours on it counts the days of the calendar. The app has the same (`agoLabel` in `PromptCompletion.swift`).
 */
export const agoLabel = (at: string, now: string, language: Language = currentLanguage()): string => {
  const tr = t(language);
  const time = DateTime.toEpochMillis(DateTime.makeUnsafe(at));
  const minutes = Math.floor((DateTime.toEpochMillis(DateTime.makeUnsafe(now)) - time) / 60_000);
  if (minutes < 1) return tr("time.justNow");
  if (minutes < 60) return tr("time.minutesAgo", { count: minutes });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return tr("time.hoursAgo", { count: hours });
  const days = daysBefore(at, now);
  return days < 7 ? tr("time.daysAgo", { count: days }) : dayFormatFor(language).format(time);
};
