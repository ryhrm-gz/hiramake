import { type Language, localeTag } from "@hiramake/i18n";
import { currentLanguage } from "../../../services/AppLanguage";

const formats = new Map<Language, Intl.DateTimeFormat>();
const formatFor = (language: Language): Intl.DateTimeFormat => {
  let format = formats.get(language);
  if (format === undefined) {
    format = new Intl.DateTimeFormat(localeTag(language), { hour: "numeric", minute: "2-digit" });
    formats.set(language, format);
  }
  return format;
};

/** The time of day, such as `20:47` or `8:47 PM`. */
export const clockTime = (at: Date | number, language: Language = currentLanguage()): string =>
  formatFor(language).format(at);
