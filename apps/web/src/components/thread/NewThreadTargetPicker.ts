import { MenuAction, type MenuContent } from "@hiramake/protocol/window";
import { Schema } from "effect";
import { Mount, UiSchema, type View } from "effect/ui";
import { Html } from "effect/ui/html";
import { Button } from "effect/ui/kit";
import { type Language } from "@hiramake/i18n";
import chevronDownSvg from "@hiramake/design/icons/chevron-down.svg" with { type: "text" };
import folderSvg from "@hiramake/design/icons/folder.svg" with { type: "text" };
import gitBranchSvg from "@hiramake/design/icons/git-branch.svg" with { type: "text" };
import homeSvg from "@hiramake/design/icons/home.svg" with { type: "text" };
import plusSvg from "@hiramake/design/icons/plus.svg" with { type: "text" };
import { AppLocale, t } from "../../services/AppLanguage";
import { defineIcon } from "../icon/Icon";
import { menuItem, ShowMenu } from "../kit/lib/ShowMenu";

const FolderIcon = defineIcon(folderSvg, { size: 12 });
const BranchIcon = defineIcon(gitBranchSvg, { size: 12 });
const HomeIcon = defineIcon(homeSvg, { size: 12 });
const PlusIcon = defineIcon(plusSvg, { size: 12 });
const ChevronIcon = defineIcon(chevronDownSvg, { size: 10 });

const ADD_REPOSITORY = "__add-repository__";
const NEW_WORKTREE = "__new-worktree__";

export const NewThreadWorktreeOption = Schema.Struct({
  path: Schema.String,
  label: Schema.String,
});
export type NewThreadWorktreeOption = typeof NewThreadWorktreeOption.Type;

export const NewThreadRepositoryOption = Schema.Struct({
  cwd: Schema.String,
  name: Schema.String,
  branch: Schema.NullOr(Schema.String),
  worktrees: Schema.Array(NewThreadWorktreeOption),
});
export type NewThreadRepositoryOption = typeof NewThreadRepositoryOption.Type;

export const NewThreadTarget = Schema.Struct({
  repositories: Schema.Array(NewThreadRepositoryOption),
  repositoryCwd: Schema.String,
  /** Null means create a new worktree on send. */
  worktreePath: Schema.NullOr(Schema.String),
});
export type NewThreadTarget = typeof NewThreadTarget.Type;

const OpenMenu = Schema.NullOr(Schema.Literals(["repository", "worktree"]));

const TargetPickerMessage = UiSchema.TaggedEnum({
  ClickedRepository: {},
  ClickedWorktree: {},
  ActedRepository: { action: MenuAction },
  ActedWorktree: { action: MenuAction },
});
type TargetPickerMessage = typeof TargetPickerMessage.Type;

export const TargetPickerEvents = UiSchema.TaggedEnum({
  PickedRepository: { cwd: Schema.String },
  PickedWorktree: { path: Schema.NullOr(Schema.String) },
  ClickedAddRepository: {},
});

const pickerButtonClass = (active: boolean) =>
  [
    "relative inline-flex items-center gap-1.5 h-6 px-2 rounded-md text-2xs font-medium",
    "transition-colors select-none cursor-pointer disabled:opacity-50 disabled:cursor-default",
    active ? "bg-ui text-tx" : "text-tx-2 hover:text-tx hover:bg-ui/70",
  ].join(" ");

/**
 * Repository and worktree pickers placed in the left side of `ThreadFooter` on the standalone New Thread screen.
 * Each opens a native `PageMenu` (`ShowMenu`) above the button.
 */
export const NewThreadTargetPicker = Html.component({
  name: "NewThreadTargetPicker",
  props: Schema.Struct({
    target: NewThreadTarget,
    disabled: Schema.Boolean,
  }),
  model: Schema.Struct({ open: OpenMenu }),
  message: TargetPickerMessage,
  events: TargetPickerEvents,
  reads: { lang: { provider: AppLocale, optional: true } },
}).make({
  init: () => ({ open: null }),
  update: {
    ClickedRepository: ($) =>
      $.props.disabled ? $.model : $.evolve({ open: $.model.open === "repository" ? null : "repository" }),
    ClickedWorktree: ($) =>
      $.props.disabled ? $.model : $.evolve({ open: $.model.open === "worktree" ? null : "worktree" }),
    ActedRepository: ($, { action }) => {
      const closed = $.evolve({ open: null });
      if (action._tag === "Closed") return closed;
      if (action.value === ADD_REPOSITORY) return closed.emit(TargetPickerEvents.ClickedAddRepository());
      return closed.emit(TargetPickerEvents.PickedRepository({ cwd: action.value }));
    },
    ActedWorktree: ($, { action }) => {
      const closed = $.evolve({ open: null });
      if (action._tag === "Closed") return closed;
      return closed.emit(
        TargetPickerEvents.PickedWorktree({ path: action.value === NEW_WORKTREE ? null : action.value }),
      );
    },
  },
  view: (h, { open }) => {
    const lang = h.reads.lang;
    const tr = t(lang);
    const { target, disabled } = h.props;
    const repository = target.repositories.find(({ cwd }) => cwd === target.repositoryCwd)!;
    const worktree = pickedWorktree(h, repository, target.worktreePath, lang);
    return h.div.class("min-w-0 flex items-center gap-1").children(
      PickerButton(h, {
        label: tr("newThread.pickRepository"),
        icon: FolderIcon(h),
        picked: repository.name,
        class: "max-w-44",
        disabled,
        onPress: TargetPickerMessage.ClickedRepository(),
        menu: open === "repository" && {
          id: h.id("repo-menu"),
          menu: repositoryMenu(target, lang),
          onAction: (action) => TargetPickerMessage.ActedRepository({ action }),
        },
      }),
      PickerButton(h, {
        label: tr("newThread.pickWorktree"),
        icon: worktree.icon,
        picked: worktree.label,
        class: "max-w-52",
        disabled,
        onPress: TargetPickerMessage.ClickedWorktree(),
        menu: open === "worktree" && {
          id: h.id("wt-menu"),
          menu: worktreeMenu(repository, target.worktreePath, lang),
          onAction: (action) => TargetPickerMessage.ActedWorktree({ action }),
        },
      }),
    );
  },
});

/** `button`: what is picked, and while it is open the menu above it to pick another from. */
const PickerButton = (
  h: Html.H<TargetPickerMessage>,
  options: {
    readonly label: string;
    readonly icon: View.Input<TargetPickerMessage>;
    readonly picked: string;
    readonly class: string;
    readonly disabled: boolean;
    readonly onPress: TargetPickerMessage;
    readonly menu:
      | false
      | {
          readonly id: string;
          readonly menu: MenuContent;
          readonly onAction: (action: MenuAction) => TargetPickerMessage;
        };
  },
) => {
  const { menu } = options;
  const open = menu !== false;
  return Button(h, { props: { disabled: options.disabled }, onPress: options.onPress })
    .attrs({ "aria-label": options.label, "aria-haspopup": "menu", "aria-expanded": open ? "true" : "false" })
    .class(pickerButtonClass(open), "min-w-0", options.class)
    .children(
      options.icon,
      h.span.class("truncate").children(options.picked),
      ChevronIcon(h).class("opacity-70"),
      open &&
        h.span
          .class("absolute inset-0 pointer-events-none")
          .onMount(ShowMenu({ id: menu.id, menu: menu.menu }).pipe(Mount.map(menu.onAction))),
    );
};

const mainWorktreeLabel = ({ branch }: NewThreadRepositoryOption, language: Language | undefined): string =>
  branch === null ? t(language)("newThread.mainWorktreeFallback") : t(language)("newThread.mainWorktree", { branch });

const pickedWorktree = (
  h: Html.H<TargetPickerMessage>,
  repository: NewThreadRepositoryOption,
  worktreePath: string | null,
  language: Language | undefined,
) => {
  if (worktreePath === null) {
    return { icon: PlusIcon(h).class("text-cy"), label: t(language)("newThread.newWorktree") };
  }
  if (worktreePath === repository.cwd) return { icon: HomeIcon(h), label: mainWorktreeLabel(repository, language) };
  const worktree = repository.worktrees.find(({ path }) => path === worktreePath)!;
  return { icon: BranchIcon(h), label: worktree.label };
};

const repositoryMenu = (target: NewThreadTarget, language?: Language): MenuContent => ({
  groups: [
    target.repositories.map((repo) =>
      menuItem({
        value: repo.cwd,
        label: repo.name,
        icon: "folder",
        picked: repo.cwd === target.repositoryCwd,
      }),
    ),
    [menuItem({ value: ADD_REPOSITORY, label: t(language)("newThread.addRepository"), icon: "folderPlus" })],
  ],
  width: 240,
  side: "top",
});

const worktreeMenu = (
  repo: NewThreadRepositoryOption,
  worktreePath: string | null,
  language?: Language,
): MenuContent => ({
  groups: [
    [
      menuItem({
        value: NEW_WORKTREE,
        label: t(language)("newThread.newWorktree"),
        icon: "plus",
        picked: worktreePath === null,
      }),
      menuItem({
        value: repo.cwd,
        label: mainWorktreeLabel(repo, language),
        icon: "home",
        picked: worktreePath === repo.cwd,
      }),
    ],
    ...(repo.worktrees.length > 0
      ? [
          repo.worktrees.map((wt) =>
            menuItem({
              value: wt.path,
              label: wt.label,
              icon: "gitBranch",
              picked: worktreePath === wt.path,
            }),
          ),
        ]
      : []),
  ],
  width: 260,
  side: "top",
});
