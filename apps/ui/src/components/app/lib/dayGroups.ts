import { daysBefore } from "../../kit/lib/agoLabel";

const monthFormat = new Intl.DateTimeFormat("ja-JP", { month: "long" });
const yearMonthFormat = new Intl.DateTimeFormat("ja-JP", { year: "numeric", month: "long" });

/** The heading that something from `at` is under: the closer to `now`, the shorter the time it stands for. */
export const dayGroupLabel = (at: string, now: string): string => {
  const days = daysBefore(at, now);
  if (days < 1) return "今日";
  if (days === 1) return "昨日";
  if (days < 7) return "過去 7 日間";
  if (days < 30) return "過去 30 日間";
  const date = new Date(at);
  return (date.getFullYear() === new Date(now).getFullYear() ? monthFormat : yearMonthFormat).format(date);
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
): ReadonlyArray<DayGroup<A>> => {
  const groups = new Map<string, Array<A>>();
  for (const item of items) {
    const label = dayGroupLabel(timeOf(item), now);
    const group = groups.get(label);
    if (group === undefined) groups.set(label, [item]);
    else group.push(item);
  }
  return Array.from(groups, ([label, items]) => ({ label, items }));
};
