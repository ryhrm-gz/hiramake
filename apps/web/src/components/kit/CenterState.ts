import type { Html } from "effect/ui/html";
import { Button } from "effect/ui/kit";
import { type Language } from "@hiramake/i18n";
import { t } from "../../services/AppLanguage";
import { LoadingIcon } from "../icon/LoadingIcon";
import { buttonClass } from "./lib/styles";

/**
 * `div` with a heading and text, centered in a pane with nothing else to show. It is the builder, so a caller can add an
 * action: `CenterState(h, { … }).children(button)`.
 */
export const CenterState = <M>(
  h: Html.H<M>,
  options: { readonly heading?: string; readonly text: string; readonly alert?: boolean },
) =>
  h.div
    .attr("role", options.alert === true ? "alert" : undefined)
    .class("flex-1 min-w-0 min-h-0 flex flex-col items-center justify-center gap-2 p-6 text-center text-tx-2")
    .children(
      options.heading !== undefined && h.h2.class("text-md font-semibold text-tx").children(options.heading),
      h.p.class("text-sm max-w-115 wrap-anywhere").children(options.text),
    );

/** The fallback a child panel shows when it fails to render: `PanelError(h, tr("common.toolTerminal"), lang)`. */
export const PanelError = <M>(h: Html.H<M>, what: string, language?: Language) => {
  const tr = t(language);
  return CenterState(h, {
    heading: tr("app.renderErrorTitle"),
    text: tr("app.renderErrorText", { what }),
    alert: true,
  });
};

/** What a pane could not read, and a button to try again. */
export const ReadFailure = <M>(
  h: Html.H<M>,
  options: {
    readonly heading: string;
    readonly text: string;
    readonly connected: boolean;
    readonly onRetry: M;
    readonly language?: Language | undefined;
  },
) =>
  CenterState(h, { heading: options.heading, text: options.text, alert: true }).children(
    Button(h, { props: { disabled: !options.connected }, onPress: options.onRetry })
      .class(buttonClass("secondary"))
      .children(t(options.language)("common.retry")),
  );

/** The loading icon and what a pane loads. It appears after a moment, so a quick load does not flash. */
export const LoadingState = <M>(h: Html.H<M>, text: string) =>
  h.div
    .attr("role", "status")
    .class(
      "flex-1 min-w-0 min-h-0 flex flex-col items-center justify-center gap-3 p-6 text-center text-sm text-tx-2 transition-opacity duration-150 delay-300 starting:opacity-0",
    )
    .children(LoadingIcon(h, { size: 24 }), text);
