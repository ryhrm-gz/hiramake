import { Schema } from "effect";
import { Html } from "effect/ui/html";
import { Case } from "effect/ui/testing";
import alertCircleSvg from "@hiramake/design/icons/alert-circle.svg" with { type: "text" };
import alertSquareSvg from "@hiramake/design/icons/alert-square.svg" with { type: "text" };
import alertTriangleSvg from "@hiramake/design/icons/alert-triangle.svg" with { type: "text" };
import arrowDownSvg from "@hiramake/design/icons/arrow-down.svg" with { type: "text" };
import arrowBackSvg from "@hiramake/design/icons/arrow-back.svg" with { type: "text" };
import arrowForwardSvg from "@hiramake/design/icons/arrow-forward.svg" with { type: "text" };
import arrowUpSvg from "@hiramake/design/icons/arrow-up.svg" with { type: "text" };
import bellSvg from "@hiramake/design/icons/bell.svg" with { type: "text" };
import boltSvg from "@hiramake/design/icons/bolt.svg" with { type: "text" };
import bracesSvg from "@hiramake/design/icons/braces.svg" with { type: "text" };
import bulbSvg from "@hiramake/design/icons/bulb.svg" with { type: "text" };
import checkSvg from "@hiramake/design/icons/check.svg" with { type: "text" };
import chevronDownSvg from "@hiramake/design/icons/chevron-down.svg" with { type: "text" };
import chevronLeftSvg from "@hiramake/design/icons/chevron-left.svg" with { type: "text" };
import chevronRightSvg from "@hiramake/design/icons/chevron-right.svg" with { type: "text" };
import chevronUpSvg from "@hiramake/design/icons/chevron-up.svg" with { type: "text" };
import clockSvg from "@hiramake/design/icons/clock.svg" with { type: "text" };
import clockPauseSvg from "@hiramake/design/icons/clock-pause.svg" with { type: "text" };
import closeSvg from "@hiramake/design/icons/close.svg" with { type: "text" };
import cloudUploadSvg from "@hiramake/design/icons/cloud-upload.svg" with { type: "text" };
import codeSvg from "@hiramake/design/icons/code.svg" with { type: "text" };
import copySvg from "@hiramake/design/icons/copy.svg" with { type: "text" };
import cubeSvg from "@hiramake/design/icons/cube.svg" with { type: "text" };
import dotsSvg from "@hiramake/design/icons/dots.svg" with { type: "text" };
import fileSvg from "@hiramake/design/icons/file.svg" with { type: "text" };
import fileDiffSvg from "@hiramake/design/icons/file-diff.svg" with { type: "text" };
import filterSvg from "@hiramake/design/icons/filter.svg" with { type: "text" };
import flagSvg from "@hiramake/design/icons/flag.svg" with { type: "text" };
import folderSvg from "@hiramake/design/icons/folder.svg" with { type: "text" };
import folderPlusSvg from "@hiramake/design/icons/folder-plus.svg" with { type: "text" };
import gaugeSvg from "@hiramake/design/icons/gauge.svg" with { type: "text" };
import gitBranchSvg from "@hiramake/design/icons/git-branch.svg" with { type: "text" };
import gitCommitSvg from "@hiramake/design/icons/git-commit.svg" with { type: "text" };
import gitMergeSvg from "@hiramake/design/icons/git-merge.svg" with { type: "text" };
import gitPullRequestSvg from "@hiramake/design/icons/git-pull-request.svg" with { type: "text" };
import gitPullRequestDraftSvg from "@hiramake/design/icons/git-pull-request-draft.svg" with { type: "text" };
import historySvg from "@hiramake/design/icons/history.svg" with { type: "text" };
import homeSvg from "@hiramake/design/icons/home.svg" with { type: "text" };
import infoSvg from "@hiramake/design/icons/info.svg" with { type: "text" };
import keyboardSvg from "@hiramake/design/icons/keyboard.svg" with { type: "text" };
import listCheckSvg from "@hiramake/design/icons/list-check.svg" with { type: "text" };
import loadingSvg from "@hiramake/design/icons/loading.svg" with { type: "text" };
import lockSvg from "@hiramake/design/icons/lock.svg" with { type: "text" };
import maximizeSvg from "@hiramake/design/icons/maximize.svg" with { type: "text" };
import messageSvg from "@hiramake/design/icons/message.svg" with { type: "text" };
import minimizeSvg from "@hiramake/design/icons/minimize.svg" with { type: "text" };
import noteSvg from "@hiramake/design/icons/note.svg" with { type: "text" };
import panelLeftSvg from "@hiramake/design/icons/panel-left.svg" with { type: "text" };
import panelRightSvg from "@hiramake/design/icons/panel-right.svg" with { type: "text" };
import pencilSvg from "@hiramake/design/icons/pencil.svg" with { type: "text" };
import phoneSvg from "@hiramake/design/icons/phone.svg" with { type: "text" };
import photoSvg from "@hiramake/design/icons/photo.svg" with { type: "text" };
import playSvg from "@hiramake/design/icons/play.svg" with { type: "text" };
import playCircleSvg from "@hiramake/design/icons/play-circle.svg" with { type: "text" };
import plusSvg from "@hiramake/design/icons/plus.svg" with { type: "text" };
import pulseSvg from "@hiramake/design/icons/pulse.svg" with { type: "text" };
import qrCodeSvg from "@hiramake/design/icons/qr-code.svg" with { type: "text" };
import questionSvg from "@hiramake/design/icons/question.svg" with { type: "text" };
import quoteSvg from "@hiramake/design/icons/quote.svg" with { type: "text" };
import refreshSvg from "@hiramake/design/icons/refresh.svg" with { type: "text" };
import searchSvg from "@hiramake/design/icons/search.svg" with { type: "text" };
import settingsSvg from "@hiramake/design/icons/settings.svg" with { type: "text" };
import sparklesSvg from "@hiramake/design/icons/sparkles.svg" with { type: "text" };
import squareArrowRightSvg from "@hiramake/design/icons/square-arrow-right.svg" with { type: "text" };
import squareDotSvg from "@hiramake/design/icons/square-dot.svg" with { type: "text" };
import squareMinusSvg from "@hiramake/design/icons/square-minus.svg" with { type: "text" };
import squarePlusSvg from "@hiramake/design/icons/square-plus.svg" with { type: "text" };
import stackSvg from "@hiramake/design/icons/stack.svg" with { type: "text" };
import stopSvg from "@hiramake/design/icons/stop.svg" with { type: "text" };
import terminalSvg from "@hiramake/design/icons/terminal.svg" with { type: "text" };
import toolSvg from "@hiramake/design/icons/tool.svg" with { type: "text" };
import trashSvg from "@hiramake/design/icons/trash.svg" with { type: "text" };
import wandSvg from "@hiramake/design/icons/wand.svg" with { type: "text" };
import worldSvg from "@hiramake/design/icons/world.svg" with { type: "text" };
import { ProviderKinds } from "@hiramake/protocol";
import { defineIcon, Icon } from "./Icon";
import { LoadingIcon } from "./LoadingIcon";
import { ProviderLogo } from "./ProviderLogo";
import { buttonClass, iconButtonClass } from "../kit/lib/styles";

const rootClass = "p-5 flex flex-col gap-4 text-tx bg-bg min-h-full";
const labelClass = "font-mono text-2xs text-tx-2 text-center break-words";
const sectionClass = "flex flex-col gap-2.5 p-3.5 rounded-lg border border-ui bg-bg-2";
const rowClass = "flex items-center flex-wrap gap-4";
const chipClass = "inline-flex items-center gap-2 py-1.5 px-2.5 rounded-md border border-ui-2 bg-ui text-xs";

const SettingsIcon = defineIcon(settingsSvg);
const PlusIcon = defineIcon(plusSvg);
const CloseIcon = defineIcon(closeSvg);
const TrashIcon = defineIcon(trashSvg);
const RefreshIcon = defineIcon(refreshSvg);

const GALLERY_ITEMS: ReadonlyArray<{ readonly name: string; readonly svg: string }> = [
  { name: "alert-circle", svg: alertCircleSvg },
  { name: "alert-square", svg: alertSquareSvg },
  { name: "alert-triangle", svg: alertTriangleSvg },
  { name: "arrow-back", svg: arrowBackSvg },
  { name: "arrow-down", svg: arrowDownSvg },
  { name: "arrow-forward", svg: arrowForwardSvg },
  { name: "arrow-up", svg: arrowUpSvg },
  { name: "bell", svg: bellSvg },
  { name: "bolt", svg: boltSvg },
  { name: "braces", svg: bracesSvg },
  { name: "bulb", svg: bulbSvg },
  { name: "check", svg: checkSvg },
  { name: "chevron-down", svg: chevronDownSvg },
  { name: "chevron-left", svg: chevronLeftSvg },
  { name: "chevron-right", svg: chevronRightSvg },
  { name: "chevron-up", svg: chevronUpSvg },
  { name: "clock", svg: clockSvg },
  { name: "clock-pause", svg: clockPauseSvg },
  { name: "close", svg: closeSvg },
  { name: "cloud-upload", svg: cloudUploadSvg },
  { name: "code", svg: codeSvg },
  { name: "copy", svg: copySvg },
  { name: "cube", svg: cubeSvg },
  { name: "dots", svg: dotsSvg },
  { name: "file", svg: fileSvg },
  { name: "file-diff", svg: fileDiffSvg },
  { name: "filter", svg: filterSvg },
  { name: "flag", svg: flagSvg },
  { name: "folder", svg: folderSvg },
  { name: "folder-plus", svg: folderPlusSvg },
  { name: "gauge", svg: gaugeSvg },
  { name: "git-branch", svg: gitBranchSvg },
  { name: "git-commit", svg: gitCommitSvg },
  { name: "git-merge", svg: gitMergeSvg },
  { name: "git-pull-request", svg: gitPullRequestSvg },
  { name: "git-pull-request-draft", svg: gitPullRequestDraftSvg },
  { name: "history", svg: historySvg },
  { name: "home", svg: homeSvg },
  { name: "info", svg: infoSvg },
  { name: "keyboard", svg: keyboardSvg },
  { name: "list-check", svg: listCheckSvg },
  { name: "loading", svg: loadingSvg },
  { name: "lock", svg: lockSvg },
  { name: "maximize", svg: maximizeSvg },
  { name: "message", svg: messageSvg },
  { name: "minimize", svg: minimizeSvg },
  { name: "note", svg: noteSvg },
  { name: "panel-left", svg: panelLeftSvg },
  { name: "panel-right", svg: panelRightSvg },
  { name: "pencil", svg: pencilSvg },
  { name: "phone", svg: phoneSvg },
  { name: "photo", svg: photoSvg },
  { name: "play", svg: playSvg },
  { name: "play-circle", svg: playCircleSvg },
  { name: "plus", svg: plusSvg },
  { name: "pulse", svg: pulseSvg },
  { name: "qr-code", svg: qrCodeSvg },
  { name: "question", svg: questionSvg },
  { name: "quote", svg: quoteSvg },
  { name: "refresh", svg: refreshSvg },
  { name: "search", svg: searchSvg },
  { name: "settings", svg: settingsSvg },
  { name: "sparkles", svg: sparklesSvg },
  { name: "square-arrow-right", svg: squareArrowRightSvg },
  { name: "square-dot", svg: squareDotSvg },
  { name: "square-minus", svg: squareMinusSvg },
  { name: "square-plus", svg: squarePlusSvg },
  { name: "stack", svg: stackSvg },
  { name: "stop", svg: stopSvg },
  { name: "terminal", svg: terminalSvg },
  { name: "tool", svg: toolSvg },
  { name: "trash", svg: trashSvg },
  { name: "wand", svg: wandSvg },
  { name: "world", svg: worldSvg },
];

const IconShowcase = Html.component({
  name: "Icon",
  props: Schema.Struct({
    mode: Schema.Literals(["gallery", "sizes", "colorsAndButtons", "loading", "providerLogos"]),
  }),
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) => {
    switch (h.props.mode) {
      case "gallery":
        return h.div.class(rootClass).children(
          h.h2.class("text-base font-semibold text-tx").children("Icon gallery"),
          h.p.class("text-xs text-tx-2").children("Every icon in svg/, at the size most are shown at and larger."),
          h.div.class("grid gap-2.5 grid-cols-[repeat(auto-fill,minmax(128px,1fr))]").children(
            GALLERY_ITEMS.map((item) =>
              h.div
                .key(item.name)
                .class(
                  "flex flex-col items-center justify-center gap-2 py-3.5 px-2.5 rounded-lg border border-ui bg-bg-2 text-tx",
                )
                .children(
                  h.div
                    .class("flex items-center gap-3")
                    .children(Icon(h, item.svg, { size: 14 }), Icon(h, item.svg, { size: 32 })),
                  h.span.class(labelClass).children(item.name),
                ),
            ),
          ),
        );

      case "sizes":
        return h.div.class(rootClass).children(
          h.h2.class("text-base font-semibold text-tx").children("Sizes"),
          h.section.class(sectionClass).children(
            h.h3.class("text-xs font-semibold text-tx-2").children("Sizes (12px – 32px)"),
            h.div.class(rowClass).children(
              ([12, 16, 20, 24, 32] as const).map((size) =>
                h.div
                  .key(`size-${size}`)
                  .class(chipClass)
                  .children(Icon(h, settingsSvg, { size }), h.span.class(labelClass).children(`${size}px`)),
              ),
            ),
          ),
        );

      case "colorsAndButtons": {
        const tones = [
          { label: "primary", color: "text-tx" },
          { label: "secondary", color: "text-tx-2" },
          { label: "muted", color: "text-tx-3" },
          { label: "accent", color: "text-cy" },
          { label: "success", color: "text-gr" },
          { label: "warning", color: "text-or" },
          { label: "danger", color: "text-re" },
        ] as const;

        return h.div.class(rootClass).children(
          h.h2.class("text-base font-semibold text-tx").children("Colors, standalone labels & buttons"),
          h.section.class(sectionClass).children(
            h.h3.class("text-xs font-semibold text-tx-2").children("currentColor inheritance & standalone role='img'"),
            h.div.class(rowClass).children(
              tones.map((tone) =>
                h.div
                  .key(tone.label)
                  .class(chipClass, tone.color)
                  .children(Icon(h, gitBranchSvg, { size: 18, label: `${tone.label} branch` }), h.span(tone.label)),
              ),
            ),
          ),
          h.section.class(sectionClass).children(
            h.h3.class("text-xs font-semibold text-tx-2").children("Inside buttons"),
            h.div.class(rowClass).children(
              h.button
                .attr("type", "button")
                .class(buttonClass("primary"))
                .children(PlusIcon(h, { size: 15 }), "New worktree"),
              h.button
                .attr("type", "button")
                .class(buttonClass("secondary"))
                .children(RefreshIcon(h, { size: 15 }), "Refresh"),
              h.button
                .attr("type", "button")
                .class(buttonClass("danger"))
                .children(TrashIcon(h, { size: 15 }), "Delete"),
              h.button
                .attr("type", "button")
                .attr("aria-label", "Settings")
                .class(iconButtonClass())
                .children(SettingsIcon(h, { size: 16 })),
              h.button
                .attr("type", "button")
                .attr("aria-label", "Close")
                .class(iconButtonClass())
                .children(CloseIcon(h, { size: 16 })),
            ),
          ),
        );
      }

      case "loading":
        return h.div.class(rootClass).children(
          h.h2.class("text-base font-semibold text-tx").children("Loading icon"),
          h.div.class(rowClass).children(
            ([12, 14, 16, 24, 48] as const).map((size) =>
              h.div
                .key(`loading-${size}`)
                .class(chipClass)
                .children(LoadingIcon(h, { size }).class("text-cy"), h.span.class(labelClass).children(`${size}px`)),
            ),
          ),
        );

      case "providerLogos":
        return h.div.class(rootClass).children(
          h.h2.class("text-base font-semibold text-tx").children("Provider logos"),
          ProviderKinds.map((provider) =>
            h.div
              .key(provider)
              .class(rowClass)
              .children(
                ([14, 16, 24, 32] as const).map((size) =>
                  h.div
                    .key(`${provider}-${size}`)
                    .class(chipClass)
                    .children(
                      ProviderLogo(h, provider, { size: `${size}px` }),
                      h.span.class(labelClass).children(`${size}px`),
                    ),
                ),
              ),
          ),
        );
    }
  },
});

export const IconCases = Case.make(IconShowcase, {
  gallery: { props: { mode: "gallery" } },
  sizes: { props: { mode: "sizes" } },
  colorsAndButtons: { props: { mode: "colorsAndButtons" } },
  loading: { props: { mode: "loading" } },
  providerLogos: { props: { mode: "providerLogos" } },
});
