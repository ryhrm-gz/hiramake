import type { Language } from "@hiramake/i18n";
import { isKnownTool, type ParsedToolInput } from "../../../parsers/ToolCallParser";
import { t } from "../../../services/AppLanguage";

/**
 * What the user is asked to approve, as a question. A tool that is not known goes by its own name, though its input may
 * look like that of another: what it does with a command, say, is not for us to tell.
 */
export const approvalTitle = (toolName: string, parsed: ParsedToolInput, language?: Language): string => {
  const tr = t(language);
  if (!isKnownTool(toolName)) return tr("approval.useTool", { toolName });
  switch (parsed._tag) {
    case "Bash":
      return tr("approval.runCommand");
    case "Edit":
    case "Patch":
    case "NotebookEdit":
      return tr("approval.editFile");
    case "Write":
      return tr("approval.writeFile");
    case "Read":
      return tr("approval.readFile");
    case "Glob":
      return tr(parsed.pattern === null ? "approval.listFolder" : "approval.search");
    case "Grep":
      return tr("approval.search");
    case "WebFetch":
      return tr("approval.fetchPage");
    case "WebSearch":
      return tr("approval.searchWeb");
    case "Agent":
      return tr("approval.startSubagent");
    default:
      return tr("approval.useTool", { toolName });
  }
};
