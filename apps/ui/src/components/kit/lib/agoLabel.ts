import { DateTime } from "effect";

const dayFormat = new Intl.DateTimeFormat("ja-JP", { month: "numeric", day: "numeric" });

/** How long before `now` something was, such as `12 分前`, or its day once that is over a week. */
export const agoLabel = (at: string, now: string): string => {
  const time = DateTime.toEpochMillis(DateTime.makeUnsafe(at));
  const minutes = Math.floor((DateTime.toEpochMillis(DateTime.makeUnsafe(now)) - time) / 60_000);
  if (minutes < 1) return "たった今";
  if (minutes < 60) return `${minutes} 分前`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} 時間前`;
  const days = Math.floor(hours / 24);
  return days < 7 ? `${days} 日前` : dayFormat.format(time);
};
