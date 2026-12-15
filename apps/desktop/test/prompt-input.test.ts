import { describe, expect, test } from "bun:test"
import { Effect, Layer, type Scope } from "effect"
import { Component } from "effect/ui"
import { HtmlLocator, HtmlPlay, HtmlScene } from "effect/ui/html/testing"
import { Locator, TestHost } from "effect/ui/testing"
import { ThreadComposerNoDeps } from "../src/renderer/components/thread/Composer"
import { PromptInput } from "../src/renderer/components/thread/PromptInput"
import { PromptInputEvents } from "../src/renderer/components/thread/lib/PromptInputModel"
import {
  completeTrigger,
  findTrigger,
  matchSkills,
  pathLevels,
} from "../src/renderer/components/thread/lib/promptTrigger"
import { promptFailingLayer, promptLayer, sampleSkills } from "../src/renderer/fixtures/prompt"
import { InterruptThread, SendTurn, SetEffort, SetModel } from "../src/renderer/services/Commands"

const textBox = HtmlLocator.role("textbox", { name: "メッセージ" })
const option = (name: string | RegExp) => HtmlLocator.role("option", { name })

describe("findTrigger", () => {
  const at = (value: string, caret = value.length) => {
    const trigger = findTrigger(value, caret)
    return trigger === null ? null : [trigger.kind, trigger.start, trigger.query]
  }

  test("finds an @ at the caret, after whitespace or Japanese text, in either width", () => {
    expect(at("@")).toEqual(["file", 0, ""])
    expect(at("see @src/a")).toEqual(["file", 4, "src/a"])
    expect(at("これ@tip")).toEqual(["file", 2, "tip"])
    expect(at("＠tip")).toEqual(["file", 0, "tip"])
    expect(at("@abc def", 3)).toEqual(["file", 0, "ab"])
  })

  test("ignores addresses, finished mentions and text without one", () => {
    expect(at("me@example")).toBeNull()
    expect(at("@src/a ")).toBeNull()
    expect(at("@\"docs/a b.md\"")).toBeNull()
    expect(at("hello")).toBeNull()
  })

  test("finds a / only at the start of the message, and not in a path", () => {
    expect(at("/")).toEqual(["skill", 0, ""])
    expect(at("／rev")).toEqual(["skill", 0, "rev"])
    expect(at("\n /rev")).toEqual(["skill", 2, "rev"])
    expect(at("run /rev")).toBeNull()
    expect(at("/usr/bin")).toBeNull()
    expect(at("/review now")).toBeNull()
  })
})

test("completeTrigger keeps whitespace around what it writes and puts the caret after it", () => {
  const complete = (value: string, caret: number, text: string) =>
    completeTrigger(value, findTrigger(value, caret)!, text)
  expect(complete("@ti", 3, "@a/Tip.ts")).toEqual({ value: "@a/Tip.ts ", caret: 10 })
  expect(complete("これ@ti", 5, "@Tip.ts")).toEqual({ value: "これ @Tip.ts ", caret: 11 })
  expect(complete("see @ti now", 7, "@Tip.ts")).toEqual({ value: "see @Tip.ts now", caret: 12 })
  expect(complete("@tiを直す", 3, "@Tip.ts")).toEqual({ value: "@Tip.ts を直す", caret: 8 })
})

test("matchSkills ranks the start of the name, then the name, then the description", () => {
  const names = (query: string) => matchSkills(sampleSkills, query).map((skill) => skill.name)
  expect(names("")).toEqual(sampleSkills.map((skill) => skill.name))
  expect(names("EFFECT")).toEqual(["effect-ts", "effect-ui"])
  expect(names("review")).toEqual(["code-review", "security-review", "simplify"])
  expect(names("zzz")).toEqual([])
})

test("pathLevels joins the outer folders of a deep path", () => {
  expect(pathLevels("a.ts")).toEqual(["a.ts"])
  expect(pathLevels("a/b.ts")).toEqual(["a", "b.ts"])
  expect(pathLevels("a/b/c/d/e/f/g.ts")).toEqual(["a/b", "c", "d", "e", "f", "g.ts"])
})

const props = (sendKey: "enter" | "mod-enter") => ({
  value: "hello",
  cwd: "/repo",
  provider: "claude" as const,
  sendKey,
  placeholder: "",
  disabled: false,
  variant: "reply" as const,
})
const PromptInputTest = PromptInput.pipe(Component.provide(promptLayer))

test("PromptInput submits on Cmd/Ctrl+Enter and leaves Enter and the input method's keys to the text box", () => {
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(PromptInputTest, props("mod-enter"))
    s.keydown(textBox, "Enter").expectIgnored()
    expect(s.defaultPrevented).toBe(false)
    s.keydown(textBox, "Enter", { meta: true, composing: true }).expectIgnored()
    s.keydown(textBox, "Enter", { meta: true }).emitted(PromptInputEvents.Submitted())
    expect(s.defaultPrevented).toBe(true)
    s.keydown(textBox, "Enter", { ctrl: true }).emitted(PromptInputEvents.Submitted())
  }).pipe(Effect.scoped, Effect.runSync)
})

test("PromptInput submits on Enter when that is the send key, but not on Shift+Enter or while composing", () => {
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(PromptInputTest, props("enter"))
    s.keydown(textBox, "Enter", { shift: true }).expectIgnored()
    s.keydown(textBox, "Enter", { composing: true }).expectIgnored()
    s.keydown(textBox, "Enter").emitted(PromptInputEvents.Submitted())
  }).pipe(Effect.scoped, Effect.runSync)
})

/** A composer with Enter as its send key, so a picking Enter that also sent would show in `sent`. */
const playComposer = Effect.fnUntraced(function*(queries: typeof promptLayer = promptLayer) {
  const sent: Array<string> = []
  const Composer = ThreadComposerNoDeps.pipe(
    Component.provide(Layer.mergeAll(
      SendTurn.toLayer(({ text }) =>
        Effect.sync(() => {
          sent.push(text)
          return { turnId: "turn-1" }
        })
      ),
      InterruptThread.toLayer(() => Effect.die("unused")),
      SetModel.toLayer(() => Effect.die("unused")),
      SetEffort.toLayer(() => Effect.die("unused")),
      queries,
    )),
  )
  const play = yield* HtmlPlay.make(Composer, {
    threadId: "t1",
    cwd: "/repo",
    provider: "claude",
    status: "idle",
    model: "default",
    effort: "high",
    connected: true,
    sendKey: "enter",
  })
  return { play, sent }
})

const run = <A, E>(effect: Effect.Effect<A, E, Scope.Scope | TestHost.TestHost>) =>
  effect.pipe(Effect.scoped, Effect.provide(TestHost.layer()), Effect.runPromise)

test("the @ menu moves with the arrow keys, wraps, and writes the picked file with Enter or Tab", () =>
  run(Effect.gen(function*() {
    const { play, sent } = yield* playComposer()
    yield* play.type(textBox, "見て@apps/server")
    yield* play.expect(option(/^server/)).toHaveAttribute("aria-selected", "true")
    yield* play.keydown(textBox, "ArrowUp")
    yield* play.expect(option(/^Http.ts/)).toHaveAttribute("aria-selected", "true")
    yield* play.keydown(textBox, "ArrowDown")
    yield* play.expect(option(/^server/)).toHaveAttribute("aria-selected", "true")

    yield* play.keydown(textBox, "Enter", { composing: true })
    yield* play.expectIgnored()
    yield* play.expect(textBox).toHaveValue("見て@apps/server")
    yield* play.keydown(textBox, "Enter")
    yield* play.expect(textBox).toHaveValue("見て @apps/server/ ")
    yield* play.expect(option(/^server/)).toBeAbsent()
    expect(sent).toEqual([])

    yield* play.type(textBox, "見て @design")
    yield* play.keydown(textBox, "Tab")
    yield* play.expect(textBox).toHaveValue("見て @\"docs/design notes.md\" ")
    yield* play.keydown(textBox, "Enter")
    expect(sent).toEqual(["見て @\"docs/design notes.md\""])
  })))

test("the / menu picks a skill by click, and Escape closes it until another is typed", () =>
  run(Effect.gen(function*() {
    const { play } = yield* playComposer()
    yield* play.type(textBox, "/rev")
    yield* play.click(option(/^security-review/))
    yield* play.expect(textBox).toHaveValue("/security-review ")

    yield* play.type(textBox, "/")
    yield* play.expect(option(/^simplify/)).toExist()
    yield* play.keydown(textBox, "Escape")
    yield* play.expect(option(/^simplify/)).toBeAbsent()
    yield* play.type(textBox, "/s")
    yield* play.expect(option(/^simplify/)).toBeAbsent()
    yield* play.type(textBox, "")
    yield* play.type(textBox, "/s")
    yield* play.expect(option(/^simplify/)).toExist()
  })))

test("a menu with nothing to pick says why and leaves Enter to the composer", () =>
  run(Effect.gen(function*() {
    const { play, sent } = yield* playComposer()
    yield* play.type(textBox, "@zzz")
    yield* play.expect(Locator.text("一致するファイルやフォルダはありません")).toExist()
    yield* play.keydown(textBox, "Enter")
    expect(sent).toEqual(["@zzz"])
  })))

test("the / menu shows why the skills could not be read", () =>
  run(Effect.gen(function*() {
    const { play } = yield* playComposer(promptFailingLayer("claude not found"))
    yield* play.type(textBox, "/")
    yield* play.expect(Locator.text("claude not found")).toExist()
  })))
