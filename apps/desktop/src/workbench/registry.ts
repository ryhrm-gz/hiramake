import { Predicate } from "effect"
import { Case } from "effect/ui/testing"

export type AnyCase = Case.Case<Case.AnyComponent, unknown>

export interface CaseGroup {
  readonly component: string
  readonly cases: ReadonlyArray<AnyCase>
}

/** The key of a case within its component: `ThreadPanel/empty` → `empty`. */
export const caseKey = (c: AnyCase): string => c.name.slice(c.name.indexOf("/") + 1)

/**
 * Finds every case exported by `modules`, as `Case.make` returns them (an
 * object of cases), grouped by component in name order.
 */
export const collectCases = (modules: Iterable<unknown>): ReadonlyArray<CaseGroup> => {
  const byComponent = new Map<string, Array<AnyCase>>()
  for (const mod of modules) {
    if (!Predicate.isObject(mod)) continue
    for (const exported of Object.values(mod)) {
      if (!Predicate.isObject(exported)) continue
      for (const value of Object.values(exported)) {
        if (!Case.isCase(value)) continue
        const component = value.component.definition.name
        const list = byComponent.get(component) ?? []
        list.push(value)
        byComponent.set(component, list)
      }
    }
  }
  return [...byComponent.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([component, cases]) => ({ component, cases }))
}

export type Selection =
  | { readonly _tag: "Case"; readonly case: AnyCase }
  | { readonly _tag: "Component"; readonly group: CaseGroup }

/**
 * What `?case=ThreadPanel/empty` or `?component=ThreadPanel` asks for; with
 * neither, or an unknown name, the first case.
 */
export const select = (groups: ReadonlyArray<CaseGroup>, search: URLSearchParams): Selection | null => {
  const caseName = search.get("case")
  if (caseName !== null) {
    for (const group of groups) {
      const hit = group.cases.find((c) => c.name === caseName)
      if (hit !== undefined) return { _tag: "Case", case: hit }
    }
  }
  const component = search.get("component")
  if (component !== null) {
    const group = groups.find((g) => g.component === component)
    if (group !== undefined) return { _tag: "Component", group }
  }
  const first = groups[0]?.cases[0]
  return first === undefined ? null : { _tag: "Case", case: first }
}

export const WIDTHS = ["full", "1280", "960", "720", "480"] as const

export const parseWidth = (search: URLSearchParams): string => {
  const w = search.get("w")
  return w !== null && (WIDTHS as ReadonlyArray<string>).includes(w) ? w : "full"
}

/** A workbench URL that keeps the current width. */
export const hrefFor = (target: { readonly case: string } | { readonly component: string }, width: string): string => {
  const params = new URLSearchParams()
  if ("case" in target) params.set("case", target.case)
  else params.set("component", target.component)
  if (width !== "full") params.set("w", width)
  return `?${params.toString()}`
}
