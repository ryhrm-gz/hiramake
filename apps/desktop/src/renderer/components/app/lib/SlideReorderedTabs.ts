import { Effect } from "effect"
import { Component, Mount } from "effect/ui"
import { Sortable } from "effect/ui/kit"

/** As long as the sidebar takes to slide, along `ease-panel`. */
const SLIDE = { duration: 220, easing: "cubic-bezier(0.32, 0.72, 0, 1)" } as const

/**
 * Slides the tabs of a tab list from where they were to where a change of their CSS `order` puts them, as a drag
 * shows the dragged tab where it would land, or a closed tab leaves room. A tab that comes or changes its width
 * does not slide.
 *
 * It watches the list's `style` attributes, so it slides the tabs after the DOM has changed but before the browser
 * paints it. A slide caught by another starts from where it has got to.
 */
export const SlideReorderedTabs = Mount.make(
  "SlideReorderedTabs",
  {},
  (list: HTMLElement) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)")
        // Where each tab was laid out, before any slide moves it.
        const lefts = new Map<HTMLElement, number>()
        const tabs = () =>
          Array.from(list.children).filter((child): child is HTMLElement =>
            child instanceof HTMLElement && child.hasAttribute(Sortable.item)
          )
        const measure = () => {
          lefts.clear()
          for (const tab of tabs()) lefts.set(tab, tab.offsetLeft)
        }
        const slide = (tab: HTMLElement, from: number) => {
          if (from === tab.offsetLeft) return
          // How far a slide still running has the tab from where it was laid out.
          const shown = Number.parseFloat(getComputedStyle(tab).translate) || 0
          const offset = from - tab.offsetLeft + shown
          for (const running of tab.getAnimations()) {
            if (running.id === "slide-reordered-tab") running.cancel()
          }
          if (Math.abs(offset) < 0.5) return
          tab.animate([{ translate: `${offset}px 0` }, { translate: "0 0" }], { ...SLIDE, id: "slide-reordered-tab" })
        }
        const observer = new MutationObserver((records) => {
          // The drag writes its own style on the dragged tab as the pointer moves, so a tab that stays put is left alone.
          const restyled = records.some((record) => record.type === "attributes" && record.target.parentNode === list)
          if (restyled && !reduceMotion.matches) {
            for (const tab of tabs()) {
              const from = lefts.get(tab)
              if (from !== undefined) slide(tab, from)
            }
          }
          measure()
        })
        // A new title or mark changes a tab's width, and so where those after it are laid out.
        observer.observe(list, {
          subtree: true,
          childList: true,
          characterData: true,
          attributes: true,
          attributeFilter: ["style"],
        })
        measure()
        return observer
      }),
      (observer) => Effect.sync(() => observer.disconnect()),
    ).pipe(Effect.andThen(Effect.never), Effect.as(Component.noop)),
)
