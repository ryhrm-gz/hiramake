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
import "./Icon.cases.css"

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
        return h.div.class("icon-cases-root").children(
          h.h2.class("icon-cases-title").children("Iconoir gallery"),
          h.p.class("icon-cases-subtitle").children(
            "Regular, solid, and clipPath-nested SVG icons rendered via defineIcon & Icon.",
          ),
          h.div.class("icon-cases-grid").children(
            GALLERY_ITEMS.map((item) =>
              h.div.key(item.name).class("icon-cases-tile").children(
                item.icon(h, { size: 22 }),
                h.span.class("icon-cases-label").children(item.name),
              )
            ),
          ),
        )

      case "sizesAndStrokes":
        return h.div.class("icon-cases-root").children(
          h.h2.class("icon-cases-title").children("Sizes & stroke widths"),
          h.section.class("icon-cases-section").children(
            h.h3.class("icon-cases-section-heading").children("Sizes (12px – 32px)"),
            h.div.class("icon-cases-row").children(
              ([12, 16, 20, 24, 32] as const).map((size) =>
                h.div.key(`size-${size}`).class("icon-cases-chip").children(
                  Icon(h, settingsSvg, { size }),
                  h.span.class("icon-cases-label").children(`${size}px`),
                )
              ),
            ),
          ),
          h.section.class("icon-cases-section").children(
            h.h3.class("icon-cases-section-heading").children("Stroke widths on regular/settings (24px)"),
            h.div.class("icon-cases-row").children(
              ([1, 1.5, 2, 2.5] as const).map((strokeWidth) =>
                h.div.key(`reg-sw-${strokeWidth}`).class("icon-cases-chip").children(
                  SettingsIcon(h, { size: 24, strokeWidth }),
                  h.span.class("icon-cases-label").children(`sw ${strokeWidth}`),
                )
              ),
            ),
          ),
          h.section.class("icon-cases-section").children(
            h.h3.class("icon-cases-section-heading").children("Stroke widths on solid/star (24px)"),
            h.div.class("icon-cases-row").children(
              ([1, 1.5, 2, 2.5] as const).map((strokeWidth) =>
                h.div.key(`solid-sw-${strokeWidth}`).class("icon-cases-chip").children(
                  StarSolidIcon(h, { size: 24, strokeWidth }),
                  h.span.class("icon-cases-label").children(`sw ${strokeWidth}`),
                )
              ),
            ),
          ),
        )

      case "colorsAndButtons": {
        const tones = [
          { label: "primary", color: "var(--color-text-primary)" },
          { label: "secondary", color: "var(--color-text-secondary)" },
          { label: "muted", color: "var(--color-text-muted)" },
          { label: "accent", color: "var(--color-accent)" },
          { label: "success", color: "var(--color-success)" },
          { label: "warning", color: "var(--color-warning)" },
          { label: "danger", color: "var(--color-danger)" },
        ] as const

        return h.div.class("icon-cases-root").children(
          h.h2.class("icon-cases-title").children("Colors, standalone labels & buttons"),
          h.section.class("icon-cases-section").children(
            h.h3.class("icon-cases-section-heading").children("currentColor inheritance & standalone role='img'"),
            h.div.class("icon-cases-row").children(
              tones.map((tone) =>
                h.div
                  .key(tone.label)
                  .class("icon-cases-chip")
                  .style({ color: tone.color })
                  .children(
                    Icon(h, gitBranchSvg, { size: 18, label: `${tone.label} branch` }),
                    h.span(tone.label),
                  )
              ),
            ),
          ),
          h.section.class("icon-cases-section").children(
            h.h3.class("icon-cases-section-heading").children("Inside buttons"),
            h.div.class("icon-cases-row").children(
              h.button.attr("type", "button").class("btn", "btn-primary").children(
                PlusIcon(h, { size: 15 }),
                "New worktree",
              ),
              h.button.attr("type", "button").class("btn", "btn-secondary").children(
                RefreshIcon(h, { size: 15 }),
                "Refresh",
              ),
              h.button.attr("type", "button").class("btn", "btn-danger-ghost").children(
                TrashIcon(h, { size: 15 }),
                "Delete",
              ),
              h.button
                .attr("type", "button")
                .attr("aria-label", "Settings")
                .class("icon-cases-icon-btn")
                .children(SettingsIcon(h, { size: 16 })),
              h.button
                .attr("type", "button")
                .attr("aria-label", "Close")
                .class("icon-cases-icon-btn")
                .children(XmarkIcon(h, { size: 16 })),
            ),
          ),
        )
      }

      case "providerLogos":
        return h.div.class("icon-cases-root").children(
          h.h2.class("icon-cases-title").children("Provider logos"),
          ProviderKinds.map((provider) =>
            h.div.key(provider).class("icon-cases-row").children(
              ([14, 16, 24, 32] as const).map((size) =>
                h.div.key(`${provider}-${size}`).class("icon-cases-chip").children(
                  ProviderLogo(h, provider, { size: `${size}px` }),
                  h.span.class("icon-cases-label").children(`${size}px`),
                )
              ),
              h.div.class("icon-cases-chip").children(ProviderName(h, provider)),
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
