import { type Language, localeTag } from "@hiramake/i18n";
import { currentLanguage } from "../../../services/AppLanguage";

const formats = new Map<Language, Intl.DateTimeFormat>();
const formatFor = (language: Language): Intl.DateTimeFormat => {
  let format = formats.get(language);
  if (format === undefined) {
    format = new Intl.DateTimeFormat(localeTag(language), {
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    });
    formats.set(language, format);
  }
  return format;
};

/** The day and the time, such as `12/30 20:47` or `12/30, 8:47 PM`. */
export const dateTimeLabel = (at: string, language: Language = currentLanguage()): string =>
  formatFor(language).format(new Date(at));
