import { Effect } from "effect"
import { Component, Mount } from "effect/ui"
import { Sortable } from "effect/ui/kit"

/**
 * Keeps the picture of a dragged tab under the pointer: it writes on the tab bar, its node, where the pressed tab is
 * held (`--tab-ghost-x`, `--tab-ghost-y`, from the bar's corner) and how wide it is (`--tab-ghost-width`).
 *
 * It follows the pointer itself, not `Sortable`'s `--sortable-drag-x`, which counts from where the tab was laid out:
 * the tab moves to where it would land while the picture stays in the hand.
 */
export const FollowDraggedTab = Mount.make(
  "FollowDraggedTab",
  {},
  (bar: HTMLElement) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        let press: {
          readonly pointer: number
          readonly x: number
          readonly y: number
          readonly left: number
          readonly top: number
        } | null = null
        const place = (left: number, top: number) => {
          bar.style.setProperty("--tab-ghost-x", `${left}px`)
          bar.style.setProperty("--tab-ghost-y", `${top}px`)
        }
        const onDown = (event: PointerEvent) => {
          if (event.button !== 0 || !(event.target instanceof Element)) return
          const tab = event.target.closest(`[${Sortable.item}]`)
          if (tab === null || !bar.contains(tab)) return
          const tabBox = tab.getBoundingClientRect()
          const barBox = bar.getBoundingClientRect()
          press = {
            pointer: event.pointerId,
            x: event.clientX,
            y: event.clientY,
            left: tabBox.left - barBox.left,
            top: tabBox.top - barBox.top,
          }
          bar.style.setProperty("--tab-ghost-width", `${tabBox.width}px`)
          place(press.left, press.top)
        }
        // The drag captures the pointer on the tab, so its moves still pass through the bar.
        const onMove = (event: PointerEvent) => {
          if (press === null || event.pointerId !== press.pointer) return
          place(press.left + event.clientX - press.x, press.top + event.clientY - press.y)
        }
        const onEnd = (event: PointerEvent) => {
          if (press !== null && event.pointerId === press.pointer) press = null
        }
        const listening = new AbortController()
        const options = { capture: true, signal: listening.signal }
        bar.addEventListener("pointerdown", onDown, options)
        bar.addEventListener("pointermove", onMove, options)
        bar.addEventListener("pointerup", onEnd, options)
        bar.addEventListener("pointercancel", onEnd, options)
        return listening
      }),
      (listening) => Effect.sync(() => listening.abort()),
    ).pipe(Effect.andThen(Effect.never), Effect.as(Component.noop)),
)
