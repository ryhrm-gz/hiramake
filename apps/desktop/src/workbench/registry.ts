import { Predicate } from "effect";
import { Case } from "effect/ui/testing";

export type AnyCase = Case.Case<Case.AnyComponent, unknown>;

export interface CaseGroup {
  readonly component: string;
  readonly cases: ReadonlyArray<AnyCase>;
}

/** The key of a case within its component: `ThreadPanel/empty` → `empty`. */
export const caseKey = (c: AnyCase): string => c.name.slice(c.name.indexOf("/") + 1);

/**
 * Finds every case exported by `modules`, as `Case.make` returns them (an
 * object of cases), grouped by component in name order.
 */
export const collectCases = (modules: Iterable<unknown>): ReadonlyArray<CaseGroup> => {
  const byComponent = new Map<string, Array<AnyCase>>();
  for (const mod of modules) {
    if (!Predicate.isObject(mod)) continue;
    for (const exported of Object.values(mod)) {
      if (!Predicate.isObject(exported)) continue;
      for (const value of Object.values(exported)) {
        if (!Case.isCase(value)) continue;
        const component = value.component.definition.name;
        const list = byComponent.get(component) ?? [];
        list.push(value);
        byComponent.set(component, list);
      }
    }
  }
  return [...byComponent.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([component, cases]) => ({ component, cases }));
};

export type Selection =
  { readonly _tag: "Case"; readonly case: AnyCase } | { readonly _tag: "Component"; readonly group: CaseGroup };

/**
 * What `?case=ThreadPanel/empty` or `?component=ThreadPanel` asks for; with
 * neither, or an unknown name, the first case.
 */
export const select = (groups: ReadonlyArray<CaseGroup>, search: URLSearchParams): Selection | null => {
  const caseName = search.get("case");
  if (caseName !== null) {
    const hit = findCase(groups, caseName);
    if (hit !== undefined) return { _tag: "Case", case: hit };
  }
  const component = search.get("component");
  if (component !== null) {
    const group = groups.find((g) => g.component === component);
    if (group !== undefined) return { _tag: "Component", group };
  }
  const first = groups[0]?.cases[0];
  return first === undefined ? null : { _tag: "Case", case: first };
};

export const WIDTHS = ["full", "1280", "960", "720", "480"] as const;

export const parseWidth = (search: URLSearchParams): string => {
  const w = search.get("w");
  return w !== null && (WIDTHS as ReadonlyArray<string>).includes(w) ? w : "full";
};

/**
 * The desktop window a whole-app case is drawn in: its title bar leaves room for the macOS traffic
 * lights or the Windows window controls, which the workbench draws over the frame. `browser` has none.
 */
export const OSES = ["mac", "windows", "browser"] as const;
export type Os = (typeof OSES)[number];

export const parseOs = (search: URLSearchParams): Os => {
  const os = search.get("os");
  return (OSES as ReadonlyArray<string>).includes(os ?? "") ? (os as Os) : "mac";
};

/** The value `process.platform` has in the desktop app on `os`, as the renderer's `data-platform`. */
export const platformOf = (os: Os): string | null => (os === "mac" ? "darwin" : os === "windows" ? "win32" : null);

/** Color scheme applied to `:root`, driving CSS `light-dark()` tokens. */
export const THEMES = ["light", "dark"] as const;
export type Theme = (typeof THEMES)[number];

export const parseTheme = (search: URLSearchParams): Theme => {
  const theme = search.get("theme");
  return (THEMES as ReadonlyArray<string>).includes(theme ?? "") ? (theme as Theme) : "dark";
};

/** How the stage draws cases; kept across links. */
export interface View {
  readonly width: string;
  readonly os: Os;
  readonly theme: Theme;
}

export type Target = { readonly case: string } | { readonly component: string } | { readonly page: "palette" };

/** `?page=palette`: every color token and the shared styles, instead of cases. */
export const isPalettePage = (search: URLSearchParams): boolean => search.get("page") === "palette";

/**
 * Cases the palette page mounts under its specimens, so a token change shows
 * on real screens too. A name that is gone is skipped.
 */
export const PALETTE_CASES: ReadonlyArray<string> = [
  "App/approvalWaiting",
  "ThreadPanel/toolGallery",
  "GitDiffPanel/mixed",
  "NewThreadPanel/drafted",
  "SettingsPanel/custom",
  "TerminalPanel/running",
  "WorktreeGitBadge/both",
];

export const findCase = (groups: ReadonlyArray<CaseGroup>, name: string): AnyCase | undefined => {
  for (const group of groups) {
    const hit = group.cases.find((c) => c.name === name);
    if (hit !== undefined) return hit;
  }
  return undefined;
};

/** A workbench URL that keeps the current width, OS, and theme. */
export const hrefFor = (target: Target, { width, os, theme }: View): string => {
  const params = new URLSearchParams();
  if ("case" in target) params.set("case", target.case);
  else if ("component" in target) params.set("component", target.component);
  else params.set("page", target.page);
  if (width !== "full") params.set("w", width);
  if (os !== "mac") params.set("os", os);
  if (theme !== "dark") params.set("theme", theme);
  return `?${params.toString()}`;
};
