import { Component, Mount } from "effect/ui";
import type { Html } from "effect/ui/html";
import { Positioning } from "effect/ui/kit";
import type { FileEntry, ProviderSkill } from "@hiramake/protocol";
import { defineIcon } from "../icon/Icon";
import { RevealSelected } from "../kit/lib/RevealSelected";
import { PromptInputMessage } from "./lib/PromptInputModel";
import { splitPath } from "../files/lib/fileTree";
import { pathLevels, type PromptSuggestion, suggestionText } from "./lib/promptTrigger";
import cubeSvg from "@tabler/icons/outline/cube.svg" with { type: "text" };
import boltSvg from "@tabler/icons/outline/bolt.svg" with { type: "text" };
import folderSvg from "@tabler/icons/outline/folder.svg" with { type: "text" };
import fileSvg from "@tabler/icons/outline/file.svg" with { type: "text" };

const FolderIcon = defineIcon(folderSvg, { size: 14 });
const FileIcon = defineIcon(fileSvg, { size: 14 });
const SkillIcon = defineIcon(boltSvg, { size: 14 });
const BuiltinSkillIcon = defineIcon(cubeSvg, { size: 14 });

type H = Html.H<PromptInputMessage>;

export interface PromptMenuState {
  readonly kind: "file" | "skill";
  /** What the suggestions complete, such as `@src/a`. */
  readonly typed: string;
  readonly suggestions: ReadonlyArray<PromptSuggestion>;
  /** The index the keys act on, or -1 while there is nothing to pick. */
  readonly highlighted: number;
  /** Shown instead of suggestions: that they load, why they didn't, or that nothing matches. */
  readonly notice: string | null;
  readonly detailHidden: boolean;
  readonly side: "top" | "bottom";
  readonly anchorId: string;
}

export const menuId = (h: H): string => h.id("menu");
export const optionId = (h: H, index: number): string => h.id(`option-${index}`);

const idSelector = (id: string): string => `[id="${id}"]`;

const popupClass = "border border-ui-2 rounded-xl bg-bg-2 shadow-popup text-sm text-tx";

/**
 * The choices for what is being typed, lined up with the composer card, and the highlighted one's
 * details beside its row. Focus stays in the text box.
 *
 * ```
 * div prompt-menu (display: contents)
 * ├─ div positioner
 * │  └─ div popup  MenuList | MenuNotice
 * └─ div positioner  SuggestionDetail (while something is highlighted)
 * ```
 */
export const PromptMenu = (h: H, menu: PromptMenuState) => {
  const highlighted = menu.suggestions[menu.highlighted];
  const args = Positioning.trackArgs(
    { sideOffset: 8, collisionPadding: 8 },
    {
      side: menu.side,
      anchorSelector: idSelector(menu.anchorId),
      collisionAvoidance: Positioning.dropdownCollisionAvoidance,
    },
  );
  return h.div.class("contents").children(
    h.div
      .popover("manual", true)
      .attr("style", Positioning.positionerStyle(args.positionMethod))
      .class("z-50")
      .onMount(Positioning.TrackPosition(args).pipe(Mount.map(() => Component.noop)))
      .children(
        h.div
          .class(
            "w-(--anchor-width) max-h-[min(330px,var(--available-height))] flex flex-col overflow-hidden",
            popupClass,
          )
          // A press in the menu leaves the focus, and with it the menu, in the text box.
          .on("mousedown", () => undefined, { preventDefault: "always" })
          .children(menu.notice === null ? MenuList(h, menu) : MenuNotice(h, menu.notice)),
      ),
    highlighted !== undefined && SuggestionDetail(h, menu, highlighted),
  );
};

/** `div`: the suggestions, one per row. */
const MenuList = (h: H, menu: PromptMenuState) =>
  h.div
    .id(menuId(h))
    .attrs({ role: "listbox", "aria-label": menu.kind === "file" ? "ファイルとフォルダ" : "スキル" })
    .class("min-h-0 overflow-y-auto scroll-py-1 p-1")
    .children(
      menu.suggestions.map((suggestion, index) =>
        SuggestionRow(h, suggestion, { index, highlighted: index === menu.highlighted }),
      ),
    );

/** `p`: why there is nothing to pick. */
const MenuNotice = (h: H, notice: string) =>
  h.p.id(menuId(h)).attr("role", "status").class("px-3 py-2.5 text-tx-2 wrap-anywhere").children(notice);

/** `div`: a suggestion's icon and name, and what tells it from others with that name. */
const SuggestionRow = (
  h: H,
  suggestion: PromptSuggestion,
  { index, highlighted }: { readonly index: number; readonly highlighted: boolean },
) => {
  const text = suggestionText(suggestion);
  const { name, description } = describe(suggestion);
  return (
    h.div
      .key(text)
      .id(optionId(h, index))
      .attrs({ role: "option", "aria-selected": highlighted ? "true" : "false" })
      .class("h-8 px-2 flex items-center gap-2 rounded-lg cursor-pointer select-none", highlighted && "bg-ui")
      .onMount(RevealSelected({ selected: highlighted, label: name }))
      // Not `pointerenter`: a list that scrolls under a resting pointer would take the highlight from the keys.
      .on("pointermove", () => (highlighted ? undefined : PromptInputMessage.HighlightedSuggestion({ index })))
      .on("click", PromptInputMessage.PickedSuggestion({ text }))
      .children(
        h.span.class("shrink-0 inline-flex text-tx-2").children(SuggestionIcon(h, suggestion)),
        h.span.class("shrink-0 max-w-3/5 truncate").children(name),
        h.span.class("min-w-0 truncate text-tx-2").children(description),
      )
  );
};

const describe = (suggestion: PromptSuggestion): { readonly name: string; readonly description: string } => {
  if (suggestion._tag === "Skill") return suggestion.skill;
  const { name, directory } = splitPath(suggestion.entry.path);
  return { name, description: directory };
};

const SuggestionIcon = (h: H, suggestion: PromptSuggestion) =>
  suggestion._tag === "Skill"
    ? suggestion.skill.builtin
      ? BuiltinSkillIcon(h)
      : SkillIcon(h)
    : suggestion.entry.kind === "directory"
      ? FolderIcon(h)
      : FileIcon(h);

/**
 * `div`: the highlighted suggestion in full, beside its row. It narrows to the room there is, and
 * shows nothing when that is too little to read.
 */
const SuggestionDetail = (h: H, menu: PromptMenuState, suggestion: PromptSuggestion) => {
  const args = Positioning.trackArgs(
    { align: "end", sideOffset: 8, collisionPadding: 8 },
    {
      side: "right",
      anchorSelector: idSelector(optionId(h, menu.highlighted)),
      collisionAvoidance: Positioning.dropdownCollisionAvoidance,
    },
  );
  return h.div
    .popover("manual", true)
    .attrs({ style: Positioning.positionerStyle(args.positionMethod), "aria-hidden": "true" })
    .class(menu.detailHidden ? "z-50 invisible" : "z-50")
    .onMount(
      Positioning.TrackPosition(args).pipe(
        Mount.map(({ anchorHidden }) => PromptInputMessage.PlacedDetail({ hidden: anchorHidden })),
      ),
    )
    .on("mousedown", () => undefined, { preventDefault: "always" })
    .children(
      h.div
        .class("@container w-[min(280px,var(--available-width))]")
        .children(
          h.div
            .class("hidden @min-[200px]:block p-3", popupClass)
            .children(suggestion._tag === "Skill" ? SkillDetail(h, suggestion.skill) : PathTree(h, suggestion)),
        ),
    );
};

/** `div`: a skill's name, where it comes from when it is the agent's own, and its description. */
const SkillDetail = (h: H, skill: ProviderSkill) =>
  h.div
    .class("flex flex-col gap-1.5")
    .children(
      h.div.class("font-medium wrap-anywhere").children(skill.name),
      skill.builtin &&
        h.div.class("flex items-center gap-1.5 text-xs text-tx-2").children(BuiltinSkillIcon(h), "組み込み"),
      h.p.class("text-tx-2 leading-[1.5] line-clamp-8 wrap-anywhere").children(skill.description),
    );

/** `div`: the folders down to a file or folder, one level per line. */
const PathTree = (h: H, { entry }: Extract<PromptSuggestion, { readonly _tag: "File" }>) =>
  h.div.children(
    pathLevels(entry.path).map((label, depth, levels) =>
      PathLevel(h, { label, depth, kind: depth < levels.length - 1 ? "folder" : entry.kind }),
    ),
  );

/** `div`: a rule for each level above, then the level's icon and name. */
const PathLevel = (
  h: H,
  level: { readonly label: string; readonly depth: number; readonly kind: FileEntry["kind"] | "folder" },
) =>
  h.div.class("h-6.5 flex items-center").children(
    Array.from({ length: level.depth }, () => h.span.class("shrink-0 self-stretch ml-1.75 w-3 border-l border-ui-2")),
    h.span.class("shrink-0 inline-flex mr-1.5 text-tx-2").children(level.kind === "file" ? FileIcon(h) : FolderIcon(h)),
    h.span.class("min-w-0 truncate", level.kind === "folder" && "text-tx-2").children(level.label),
  );
