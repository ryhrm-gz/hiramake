import { Schema } from "effect"
import { Html } from "effect/ui/html"
import { Case } from "effect/ui/testing"
import checkSvg from "iconoir/icons/regular/check.svg" with { type: "text" }
import clockSvg from "iconoir/icons/regular/clock.svg" with { type: "text" }
import copySvg from "iconoir/icons/regular/copy.svg" with { type: "text" }
import folderSvg from "iconoir/icons/regular/folder.svg" with { type: "text" }
import gitBranchSvg from "iconoir/icons/regular/git-branch.svg" with { type: "text" }
import gitSvg from "iconoir/icons/regular/git.svg" with { type: "text" }
import openNewWindowSvg from "iconoir/icons/regular/open-new-window.svg" with { type: "text" }
import plusSvg from "iconoir/icons/regular/plus.svg" with { type: "text" }
import refreshSvg from "iconoir/icons/regular/refresh.svg" with { type: "text" }
import settingsSvg from "iconoir/icons/regular/settings.svg" with { type: "text" }
import starSvg from "iconoir/icons/regular/star.svg" with { type: "text" }
import terminalSvg from "iconoir/icons/regular/terminal.svg" with { type: "text" }
import trashSvg from "iconoir/icons/regular/trash.svg" with { type: "text" }
import warningTriangleSvg from "iconoir/icons/regular/warning-triangle.svg" with { type: "text" }
import xmarkSvg from "iconoir/icons/regular/xmark.svg" with { type: "text" }
import starSolidSvg from "iconoir/icons/solid/star.svg" with { type: "text" }
import { ProviderKinds } from "@ade/protocol"
import { defineIcon, Icon, type IconView } from "./Icon"
import { ProviderLogo, ProviderName } from "./ProviderLogo"
import { buttonClass } from "../kit/lib/styles"

const rootClass = "p-5 flex flex-col gap-4 text-tx bg-bg min-h-full"
const labelClass = "font-mono text-2xs text-tx-2 text-center break-words"
const sectionClass = "flex flex-col gap-2.5 p-3.5 rounded-lg border border-ui bg-bg-2"
const rowClass = "flex items-center flex-wrap gap-4"
const chipClass = "inline-flex items-center gap-2 py-1.5 px-2.5 rounded-md border border-ui-2 bg-ui text-xs"

const SettingsIcon = defineIcon(settingsSvg)
const PlusIcon = defineIcon(plusSvg)
const XmarkIcon = defineIcon(xmarkSvg)
const GitBranchIcon = defineIcon(gitBranchSvg)
const GitIcon = defineIcon(gitSvg)
const TerminalIcon = defineIcon(terminalSvg)
const FolderIcon = defineIcon(folderSvg)
const CopyIcon = defineIcon(copySvg)
const ClockIcon = defineIcon(clockSvg)
const OpenNewWindowIcon = defineIcon(openNewWindowSvg)
const StarIcon = defineIcon(starSvg)
const StarSolidIcon = defineIcon(starSolidSvg)
const CheckIcon = defineIcon(checkSvg)
const WarningTriangleIcon = defineIcon(warningTriangleSvg)
const TrashIcon = defineIcon(trashSvg)
const RefreshIcon = defineIcon(refreshSvg)

const GALLERY_ITEMS: ReadonlyArray<{ readonly name: string; readonly icon: IconView }> = [
  { name: "regular/settings", icon: SettingsIcon },
  { name: "regular/plus", icon: PlusIcon },
  { name: "regular/xmark", icon: XmarkIcon },
  { name: "regular/git-branch", icon: GitBranchIcon },
  { name: "regular/git", icon: GitIcon },
  { name: "regular/terminal", icon: TerminalIcon },
  { name: "regular/folder", icon: FolderIcon },
  { name: "regular/copy", icon: CopyIcon },
  { name: "regular/clock", icon: ClockIcon },
  { name: "regular/open-new-window", icon: OpenNewWindowIcon },
  { name: "regular/star", icon: StarIcon },
  { name: "solid/star", icon: StarSolidIcon },
  { name: "regular/check", icon: CheckIcon },
  { name: "regular/warning-triangle", icon: WarningTriangleIcon },
  { name: "regular/trash", icon: TrashIcon },
  { name: "regular/refresh", icon: RefreshIcon },
]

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
          h.h2.class("text-base font-semibold text-tx").children("Iconoir gallery"),
          h.p.class("text-xs text-tx-2").children(
            "Regular, solid, and clipPath-nested SVG icons rendered via defineIcon & Icon.",
          ),
          h.div.class("grid gap-2.5 grid-cols-[repeat(auto-fill,minmax(128px,1fr))]").children(
            GALLERY_ITEMS.map((item) =>
              h.div.key(item.name).class("flex flex-col items-center justify-center gap-2 py-3.5 px-2.5 rounded-lg border border-ui bg-bg-2 text-tx").children(
                item.icon(h, { size: 22 }),
                h.span.class(labelClass).children(item.name),
              )
            ),
          ),
        )

      case "sizesAndStrokes":
        return h.div.class(rootClass).children(
          h.h2.class("text-base font-semibold text-tx").children("Sizes & stroke widths"),
          h.section.class(sectionClass).children(
            h.h3.class("text-xs font-semibold text-tx-2").children("Sizes (12px – 32px)"),
            h.div.class(rowClass).children(
              ([12, 16, 20, 24, 32] as const).map((size) =>
                h.div.key(`size-${size}`).class(chipClass).children(
                  Icon(h, settingsSvg, { size }),
                  h.span.class(labelClass).children(`${size}px`),
                )
              ),
            ),
          ),
          h.section.class(sectionClass).children(
            h.h3.class("text-xs font-semibold text-tx-2").children("Stroke widths on regular/settings (24px)"),
            h.div.class(rowClass).children(
              ([1, 1.5, 2, 2.5] as const).map((strokeWidth) =>
                h.div.key(`reg-sw-${strokeWidth}`).class(chipClass).children(
                  SettingsIcon(h, { size: 24, strokeWidth }),
                  h.span.class(labelClass).children(`sw ${strokeWidth}`),
                )
              ),
            ),
          ),
          h.section.class(sectionClass).children(
            h.h3.class("text-xs font-semibold text-tx-2").children("Stroke widths on solid/star (24px)"),
            h.div.class(rowClass).children(
              ([1, 1.5, 2, 2.5] as const).map((strokeWidth) =>
                h.div.key(`solid-sw-${strokeWidth}`).class(chipClass).children(
                  StarSolidIcon(h, { size: 24, strokeWidth }),
                  h.span.class(labelClass).children(`sw ${strokeWidth}`),
                )
              ),
            ),
          ),
        )

      case "colorsAndButtons": {
        const tones = [
          { label: "primary", color: "text-tx" },
          { label: "secondary", color: "text-tx-2" },
          { label: "muted", color: "text-tx-3" },
          { label: "accent", color: "text-bl" },
          { label: "success", color: "text-gr" },
          { label: "warning", color: "text-ye" },
          { label: "danger", color: "text-re" },
        ] as const

        return h.div.class(rootClass).children(
          h.h2.class("text-base font-semibold text-tx").children("Colors, standalone labels & buttons"),
          h.section.class(sectionClass).children(
            h.h3.class("text-xs font-semibold text-tx-2").children("currentColor inheritance & standalone role='img'"),
            h.div.class(rowClass).children(
              tones.map((tone) =>
                h.div
                  .key(tone.label)
                  .class(chipClass, tone.color)
                  .children(
                    Icon(h, gitBranchSvg, { size: 18, label: `${tone.label} branch` }),
                    h.span(tone.label),
                  )
              ),
            ),
          ),
          h.section.class(sectionClass).children(
            h.h3.class("text-xs font-semibold text-tx-2").children("Inside buttons"),
            h.div.class(rowClass).children(
              h.button.attr("type", "button").class(buttonClass("primary")).children(
                PlusIcon(h, { size: 15 }),
                "New worktree",
              ),
              h.button.attr("type", "button").class(buttonClass("secondary")).children(
                RefreshIcon(h, { size: 15 }),
                "Refresh",
              ),
              h.button.attr("type", "button").class(buttonClass("danger")).children(
                TrashIcon(h, { size: 15 }),
                "Delete",
              ),
              h.button
                .attr("type", "button")
                .attr("aria-label", "Settings")
                .class("inline-flex items-center justify-center rounded-md border border-ui-2 bg-ui text-tx-2 cursor-pointer size-7 hover:text-tx hover:bg-bg-2")
                .children(SettingsIcon(h, { size: 16 })),
              h.button
                .attr("type", "button")
                .attr("aria-label", "Close")
                .class("inline-flex items-center justify-center rounded-md border border-ui-2 bg-ui text-tx-2 cursor-pointer size-7 hover:text-tx hover:bg-bg-2")
                .children(XmarkIcon(h, { size: 16 })),
            ),
          ),
        )
      }

      case "providerLogos":
        return h.div.class(rootClass).children(
          h.h2.class("text-base font-semibold text-tx").children("Provider logos"),
          ProviderKinds.map((provider) =>
            h.div.key(provider).class(rowClass).children(
              ([14, 16, 24, 32] as const).map((size) =>
                h.div.key(`${provider}-${size}`).class(chipClass).children(
                  ProviderLogo(h, provider, { size: `${size}px` }),
                  h.span.class(labelClass).children(`${size}px`),
                )
              ),
              h.div.class(chipClass).children(ProviderName(h, provider)),
            )
          ),
        )
    }
  },
})

export const IconCases = Case.make(IconShowcase, {
  gallery: { props: { mode: "gallery" } },
  sizesAndStrokes: { props: { mode: "sizesAndStrokes" } },
  colorsAndButtons: { props: { mode: "colorsAndButtons" } },
  providerLogos: { props: { mode: "providerLogos" } },
})
