import { Schema } from "effect";
import { Html } from "effect/ui/html";
import { Case } from "effect/ui/testing";
import checkSvg from "@tabler/icons/outline/check.svg" with { type: "text" };
import clockSvg from "@tabler/icons/outline/clock.svg" with { type: "text" };
import copySvg from "@tabler/icons/outline/copy.svg" with { type: "text" };
import folderSvg from "@tabler/icons/outline/folder.svg" with { type: "text" };
import gitBranchSvg from "@tabler/icons/outline/git-branch.svg" with { type: "text" };
import brandGitSvg from "@tabler/icons/outline/brand-git.svg" with { type: "text" };
import externalLinkSvg from "@tabler/icons/outline/external-link.svg" with { type: "text" };
import plusSvg from "@tabler/icons/outline/plus.svg" with { type: "text" };
import refreshSvg from "@tabler/icons/outline/refresh.svg" with { type: "text" };
import settingsSvg from "@tabler/icons/outline/settings.svg" with { type: "text" };
import starSvg from "@tabler/icons/outline/star.svg" with { type: "text" };
import terminal2Svg from "@tabler/icons/outline/terminal-2.svg" with { type: "text" };
import trashSvg from "@tabler/icons/outline/trash.svg" with { type: "text" };
import alertTriangleSvg from "@tabler/icons/outline/alert-triangle.svg" with { type: "text" };
import xSvg from "@tabler/icons/outline/x.svg" with { type: "text" };
import starFilledSvg from "@tabler/icons/filled/star.svg" with { type: "text" };
import { ProviderKinds } from "@hiramake/protocol";
import { defineIcon, Icon, type IconView } from "./Icon";
import { ProviderLogo, ProviderName } from "./ProviderLogo";
import { buttonClass } from "../kit/lib/styles";

const rootClass = "p-5 flex flex-col gap-4 text-tx bg-bg min-h-full";
const labelClass = "font-mono text-2xs text-tx-2 text-center break-words";
const sectionClass = "flex flex-col gap-2.5 p-3.5 rounded-lg border border-ui bg-bg-2";
const rowClass = "flex items-center flex-wrap gap-4";
const chipClass = "inline-flex items-center gap-2 py-1.5 px-2.5 rounded-md border border-ui-2 bg-ui text-xs";

const SettingsIcon = defineIcon(settingsSvg);
const PlusIcon = defineIcon(plusSvg);
const XIcon = defineIcon(xSvg);
const GitBranchIcon = defineIcon(gitBranchSvg);
const BrandGitIcon = defineIcon(brandGitSvg);
const TerminalIcon = defineIcon(terminal2Svg);
const FolderIcon = defineIcon(folderSvg);
const CopyIcon = defineIcon(copySvg);
const ClockIcon = defineIcon(clockSvg);
const ExternalLinkIcon = defineIcon(externalLinkSvg);
const StarIcon = defineIcon(starSvg);
const StarFilledIcon = defineIcon(starFilledSvg);
const CheckIcon = defineIcon(checkSvg);
const AlertTriangleIcon = defineIcon(alertTriangleSvg);
const TrashIcon = defineIcon(trashSvg);
const RefreshIcon = defineIcon(refreshSvg);

const GALLERY_ITEMS: ReadonlyArray<{ readonly name: string; readonly icon: IconView }> = [
  { name: "outline/settings", icon: SettingsIcon },
  { name: "outline/plus", icon: PlusIcon },
  { name: "outline/x", icon: XIcon },
  { name: "outline/git-branch", icon: GitBranchIcon },
  { name: "outline/brand-git", icon: BrandGitIcon },
  { name: "outline/terminal-2", icon: TerminalIcon },
  { name: "outline/folder", icon: FolderIcon },
  { name: "outline/copy", icon: CopyIcon },
  { name: "outline/clock", icon: ClockIcon },
  { name: "outline/external-link", icon: ExternalLinkIcon },
  { name: "outline/star", icon: StarIcon },
  { name: "filled/star", icon: StarFilledIcon },
  { name: "outline/check", icon: CheckIcon },
  { name: "outline/alert-triangle", icon: AlertTriangleIcon },
  { name: "outline/trash", icon: TrashIcon },
  { name: "outline/refresh", icon: RefreshIcon },
];

const IconShowcase = Html.component({
  name: "Icon",
  props: Schema.Struct({
    mode: Schema.Literals(["gallery", "sizesAndStrokes", "colorsAndButtons", "providerLogos"]),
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
          h.h2.class("text-base font-semibold text-tx").children("Tabler Icons gallery"),
          h.p.class("text-xs text-tx-2").children("Outline and filled SVG icons rendered via defineIcon & Icon."),
          h.div.class("grid gap-2.5 grid-cols-[repeat(auto-fill,minmax(128px,1fr))]").children(
            GALLERY_ITEMS.map((item) =>
              h.div
                .key(item.name)
                .class(
                  "flex flex-col items-center justify-center gap-2 py-3.5 px-2.5 rounded-lg border border-ui bg-bg-2 text-tx",
                )
                .children(item.icon(h, { size: 22 }), h.span.class(labelClass).children(item.name)),
            ),
          ),
        );

      case "sizesAndStrokes":
        return h.div.class(rootClass).children(
          h.h2.class("text-base font-semibold text-tx").children("Sizes & stroke widths"),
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
          h.section.class(sectionClass).children(
            h.h3.class("text-xs font-semibold text-tx-2").children("Stroke widths on outline/settings (24px)"),
            h.div.class(rowClass).children(
              ([1, 1.5, 2, 2.5] as const).map((strokeWidth) =>
                h.div
                  .key(`sw-${strokeWidth}`)
                  .class(chipClass)
                  .children(
                    SettingsIcon(h, { size: 24, strokeWidth }),
                    h.span.class(labelClass).children(`sw ${strokeWidth}`),
                  ),
              ),
            ),
          ),
        );

      case "colorsAndButtons": {
        const tones = [
          { label: "primary", color: "text-tx" },
          { label: "secondary", color: "text-tx-2" },
          { label: "muted", color: "text-tx-3" },
          { label: "accent", color: "text-bl" },
          { label: "success", color: "text-gr" },
          { label: "warning", color: "text-ye" },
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
                .class(
                  "inline-flex items-center justify-center rounded-md border border-ui-2 bg-ui text-tx-2 cursor-pointer size-7 hover:text-tx hover:bg-bg-2",
                )
                .children(SettingsIcon(h, { size: 16 })),
              h.button
                .attr("type", "button")
                .attr("aria-label", "Close")
                .class(
                  "inline-flex items-center justify-center rounded-md border border-ui-2 bg-ui text-tx-2 cursor-pointer size-7 hover:text-tx hover:bg-bg-2",
                )
                .children(XIcon(h, { size: 16 })),
            ),
          ),
        );
      }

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
                h.div.class(chipClass).children(ProviderName(h, provider)),
              ),
          ),
        );
    }
  },
});

export const IconCases = Case.make(IconShowcase, {
  gallery: { props: { mode: "gallery" } },
  sizesAndStrokes: { props: { mode: "sizesAndStrokes" } },
  colorsAndButtons: { props: { mode: "colorsAndButtons" } },
  providerLogos: { props: { mode: "providerLogos" } },
});
