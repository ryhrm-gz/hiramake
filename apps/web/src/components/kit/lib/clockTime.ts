const format = new Intl.DateTimeFormat("ja-JP", { hour: "numeric", minute: "2-digit" });

/** The time of day, such as `20:47`. */
export const clockTime = (at: Date | number): string => format.format(at);
