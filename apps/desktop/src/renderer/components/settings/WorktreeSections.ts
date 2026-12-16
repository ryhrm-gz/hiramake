import type { Html } from "effect/ui/html"
import { Button, Input } from "effect/ui/kit"
import {
  type BranchNamingModel,
  type EffortLevel,
  type ProviderCatalogEntry,
  ProviderKinds,
  type ProviderModel,
  type Settings,
} from "@ade/protocol"
import {
  catalogForProvider,
  clampEffortToSupported,
  effortLabel,
  parseEffortLevel,
  providerOptions,
  supportedEffortsForModel,
} from "../../state/WorkspaceState"
import { ProviderLogo } from "../icon/ProviderLogo"
import { selectMenu } from "../kit/SelectMenu"
import { toggleSwitch } from "../kit/Toggle"
import { buttonClass, inputClass } from "../kit/lib/styles"
import { SettingsPanelMessage } from "./lib/SettingsPanelModel"
import { SettingsGroup, SettingsRow } from "./SettingsRow"

type H = Html.H<SettingsPanelMessage>

/** Shown when no folder is set; the server owns the actual default. */
export const defaultWorktreeRootLabel = "~/ryhrm-gz-ade"

/** What every section of the server's settings reads. */
export interface SettingsSectionState {
  readonly settings: Settings
  readonly connected: boolean
  /** A settings update is being saved. */
  readonly saving: boolean
}

/**
 * ```
 * section "Worktree フォルダ"
 * └─ form
 *    ├─ input  the folder
 *    ├─ p hint
 *    └─ div actions  Save, Use default
 * ```
 */
export const WorktreeFolderSection = (h: H, state: SettingsSectionState, draft: string) => {
  const { connected, saving } = state
  const worktreeRoot = state.settings.worktreeRoot
  const unchanged = draft.trim() === (worktreeRoot ?? "")
  return SettingsGroup(
    h,
    { heading: "Worktree フォルダ" },
    h.form.class("flex flex-col gap-2.5 py-4").on("submit", SettingsPanelMessage.SubmittedSettings()).children(
      Input(h, {
        props: { value: draft, disabled: saving },
        onUpdate: ({ value }) => SettingsPanelMessage.UpdatedDraft({ value }),
      })
        .attrs({
          type: "text",
          "aria-label": "Worktree フォルダ",
          placeholder: defaultWorktreeRootLabel,
          spellcheck: "false",
        })
        .class(inputClass()),
      h.p.class("text-xs text-tx-2").children(
        "新しい Worktree は ",
        h.span.class("font-mono text-xs").children("<folder>/<project>/<worktree>"),
        " として作成されます。同名のプロジェクトがある場合は別フォルダが割り当てられます。空欄にするとデフォルト（",
        h.span.class("font-mono text-xs").children(defaultWorktreeRootLabel),
        "）が使われます。既存の Worktree は移動されません。",
      ),
      h.div.class("flex gap-2").children(
        Button(h, { props: { type: "submit", disabled: !connected || saving || unchanged } })
          .class(buttonClass("primary"))
          .children(saving ? "保存中…" : "保存"),
        Button(h, {
          props: { disabled: !connected || saving || worktreeRoot === null },
          onPress: SettingsPanelMessage.ClickedUseDefault(),
        })
          .class(buttonClass("secondary"))
          .children("デフォルトに戻す"),
      ),
    ),
  )
}

/** What the naming selects read besides the settings. */
interface NamingModels {
  readonly catalog: ReadonlyArray<ProviderCatalogEntry> | undefined
  readonly loading: boolean
}

/** `section "ブランチ名の自動生成"`: the model that names branches, as one setting. */
export const BranchNamingSection = (h: H, state: SettingsSectionState, models: NamingModels) =>
  SettingsGroup(
    h,
    { heading: "ブランチ名の自動生成" },
    SettingsRow(
      h,
      {
        title: "命名に使うモデル",
        description: "最初に送ったプロンプトからブランチ名を付けます。",
        tallControl: true,
      },
      BranchNamingSelects(h, state, models),
    ),
  )

/** The provider an option of the naming select stands for; undefined for the thread's own. */
const namingProvider = (value: string) => ProviderKinds.find((kind) => kind === value)

/**
 * `div`: the provider, then its model and (when the model has levels) the effort, unless the thread's
 * own are used. One under the other and equally wide, so none moves with what the others show.
 */
const BranchNamingSelects = (h: H, state: SettingsSectionState, models: NamingModels) => {
  const { branchNaming, agents } = state.settings
  const disabled = !state.connected || state.saving
  const catalog = branchNaming === null ? undefined : catalogForProvider(models.catalog, branchNaming.provider)
  const effortsOf = (model: string | null) =>
    branchNaming === null ? [] : supportedEffortsForModel(model ?? agents[branchNaming.provider].defaultModel, catalog)
  return h.div.class("shrink-0 w-60 flex flex-col gap-1.5").children(
    selectMenu(h, {
      key: "branch-naming:provider",
      label: "命名に使う Provider",
      value: branchNaming?.provider ?? "",
      options: [{ value: "", label: "スレッドと同じ" }, ...providerOptions],
      disabled,
      labelClass: "sr-only",
      optionIcon: (value) => {
        const provider = namingProvider(value)
        return provider !== undefined && ProviderLogo(h, provider, { size: "14px" })
      },
      onPick: (value) => {
        const provider = namingProvider(value)
        return SettingsPanelMessage.ChangedBranchNaming({
          branchNaming: provider === undefined ? null : { provider, model: null, effort: null },
        })
      },
    }),
    branchNaming !== null && NamingModelSelect(h, {
      branchNaming,
      available: catalog?.models ?? [],
      disabled,
      loading: models.loading,
      effortsOf,
    }),
    branchNaming !== null && NamingEffortSelect(h, { branchNaming, supported: effortsOf(branchNaming.model), disabled }),
  )
}

/** The provider's models. A picked model keeps the effort as far as it has that level. */
const NamingModelSelect = (h: H, { branchNaming, available, disabled, loading, effortsOf }: {
  readonly branchNaming: BranchNamingModel
  readonly available: ReadonlyArray<ProviderModel>
  readonly disabled: boolean
  readonly loading: boolean
  readonly effortsOf: (model: string | null) => ReadonlyArray<EffortLevel>
}) => {
  const chosen = branchNaming.model
  const options = chosen === null || available.some((model) => model.id === chosen)
    ? available
    : [{ id: chosen, name: chosen }, ...available]
  return selectMenu(h, {
    key: "branch-naming:model",
    label: "命名に使う Model",
    value: chosen ?? "",
    options: [{ value: "", label: "デフォルト" }, ...options.map(({ id, name }) => ({ value: id, label: name }))],
    disabled: disabled || (loading && options.length === 0),
    labelClass: "sr-only",
    onPick: (value) => {
      const model = value === "" ? null : value
      const effort = branchNaming.effort === null ? null : clampEffortToSupported(branchNaming.effort, effortsOf(model))
      return SettingsPanelMessage.ChangedBranchNaming({ branchNaming: { ...branchNaming, model, effort } })
    },
  })
}

/** The model's effort levels, or nothing when it has none. */
const NamingEffortSelect = (h: H, { branchNaming, supported, disabled }: {
  readonly branchNaming: BranchNamingModel
  readonly supported: ReadonlyArray<EffortLevel>
  readonly disabled: boolean
}) => {
  const chosen = branchNaming.effort
  const levels = chosen === null || supported.includes(chosen) ? supported : [chosen, ...supported]
  return levels.length > 0 &&
    selectMenu(h, {
      key: "branch-naming:effort",
      label: "命名に使う Effort",
      value: chosen ?? "",
      options: [{ value: "", label: "デフォルト" }, ...levels.map((level) => ({ value: level, label: effortLabel(level) }))],
      disabled,
      labelClass: "sr-only",
      onPick: (value) =>
        SettingsPanelMessage.ChangedBranchNaming({ branchNaming: { ...branchNaming, effort: parseEffortLevel(value) } }),
    })
}

/** `section "Worktree の削除"`: whether it deletes the threads, and the branch. */
export const DeletingWorktreesSection = (h: H, state: SettingsSectionState) => {
  const disabled = !state.connected || state.saving
  return SettingsGroup(
    h,
    { heading: "Worktree の削除" },
    SettingsRow(
      h,
      {
        title: "Worktree のスレッドも削除する",
        description: "オフにすると、削除した Worktree のスレッドはプロジェクトフォルダの履歴に読み取り専用として残ります。",
        labelsControl: true,
      },
      toggleSwitch(h, {
        checked: state.settings.deleteThreadsWithWorktree,
        disabled,
        onToggle: (checked) => SettingsPanelMessage.ToggledDeleteThreads({ checked }),
      }),
    ),
    SettingsRow(
      h,
      {
        title: "Worktree のローカルブランチも削除する",
        description: "他のブランチにマージ・プッシュされていないコミットを含め、ブランチは強制削除されます。",
        labelsControl: true,
      },
      toggleSwitch(h, {
        checked: state.settings.deleteBranchWithWorktree,
        disabled,
        onToggle: (checked) => SettingsPanelMessage.ToggledDeleteBranch({ checked }),
      }),
    ),
  )
}
