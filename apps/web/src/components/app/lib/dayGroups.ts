import { type Language, localeTag } from "@hiramake/i18n";
import { currentLanguage, t } from "../../../services/AppLanguage";
import { daysBefore } from "../../kit/lib/agoLabel";

const monthFormats = new Map<Language, Intl.DateTimeFormat>();
const yearMonthFormats = new Map<Language, Intl.DateTimeFormat>();

const monthFormatFor = (language: Language): Intl.DateTimeFormat => {
  let format = monthFormats.get(language);
  if (format === undefined) {
    format = new Intl.DateTimeFormat(localeTag(language), { month: "long" });
    monthFormats.set(language, format);
  }
  return format;
};

const yearMonthFormatFor = (language: Language): Intl.DateTimeFormat => {
  let format = yearMonthFormats.get(language);
  if (format === undefined) {
    format = new Intl.DateTimeFormat(localeTag(language), { year: "numeric", month: "long" });
    yearMonthFormats.set(language, format);
  }
  return format;
};

/** The heading that something from `at` is under: the closer to `now`, the shorter the time it stands for. */
export const dayGroupLabel = (at: string, now: string, language: Language = currentLanguage()): string => {
  const tr = t(language);
  const days = daysBefore(at, now);
  if (days < 1) return tr("dayGroup.today");
  if (days === 1) return tr("dayGroup.yesterday");
  if (days < 7) return tr("dayGroup.past7Days");
  if (days < 30) return tr("dayGroup.past30Days");
  const date = new Date(at);
  return (
    date.getFullYear() === new Date(now).getFullYear() ? monthFormatFor(language) : yearMonthFormatFor(language)
  ).format(date);
};

export interface DayGroup<A> {
  readonly label: string;
  readonly items: ReadonlyArray<A>;
}

/** `items`, which are in order, newest first, under a heading for each span of time that has any. */
export const groupByDay = <A>(
  items: ReadonlyArray<A>,
  timeOf: (item: A) => string,
  now: string,
  language: Language = currentLanguage(),
): ReadonlyArray<DayGroup<A>> => {
  const groups = new Map<string, Array<A>>();
  for (const item of items) {
    const label = dayGroupLabel(timeOf(item), now, language);
    const group = groups.get(label);
    if (group === undefined) groups.set(label, [item]);
    else group.push(item);
  }
  return Array.from(groups, ([label, items]) => ({ label, items }));
};
