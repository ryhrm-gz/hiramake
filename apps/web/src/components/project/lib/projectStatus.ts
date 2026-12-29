import { type Language } from "@hiramake/i18n";
import type { ProjectThreadStatus } from "@hiramake/protocol";
import { t } from "../../../services/AppLanguage";

/** How a thread of a project stands, in a word. */
export const projectStatusLabel = (status: ProjectThreadStatus, language?: Language): string => {
  const tr = t(language);
  switch (status) {
    case "needsYou":
      return tr("common.projectNeedsYou");
    case "review":
      return tr("common.projectReview");
    case "working":
      return tr("common.projectWorking");
    case "waiting":
      return tr("common.projectWaiting");
    case "proposed":
      return tr("common.projectProposed");
    case "completed":
      return tr("common.projectCompleted");
  }
};
