import { describe, expect, test } from "bun:test";
import { Effect, Layer, type Scope } from "effect";
import { Component } from "effect/ui";
import { HtmlLocator, HtmlPlay, HtmlScene } from "effect/ui/html/testing";
import { Locator, TestHost } from "effect/ui/testing";
import { ThreadComposerNoDeps } from "../src/renderer/components/thread/Composer";
import { PromptInput } from "../src/renderer/components/thread/PromptInput";
import { EditPrompt, PromptEditorEvent } from "../src/renderer/components/thread/lib/PromptEditor";
import { PromptInputEvents } from "../src/renderer/components/thread/lib/PromptInputModel";
import {
  caretAfter,
  formatPrompt,
  locateCaret,
  mentionLabel,
  parsePrompt,
  type PromptPart,
  tidyParts,
} from "../src/renderer/components/thread/lib/promptText";
import {
  completeTrigger,
  findTrigger,
  matchSkills,
  pathLevels,
} from "../src/renderer/components/thread/lib/promptTrigger";
import { attachmentsLayer } from "../src/renderer/fixtures/attachments";
import { promptFailingLayer, promptLayer, sampleSkills } from "../src/renderer/fixtures/prompt";
import { InterruptThread, SendTurn, SetEffort, SetModel } from "../src/renderer/services/Commands";
import { shownPrompt, typedPrompt } from "./prompt-editor";

const textBox = HtmlLocator.role("textbox", { name: "メッセージ" });
const option = (name: string | RegExp) => HtmlLocator.role("option", { name });

describe("findTrigger", () => {
  const at = (value: string, caret = value.length, typedFrom = 0) => {
    const trigger = findTrigger(value, { at: caret, typedFrom });
    return trigger === null ? null : [trigger.kind, trigger.start, trigger.query];
  };

  test("finds an @ at the caret, after whitespace or Japanese text, in either width", () => {
    expect(at("@")).toEqual(["file", 0, ""]);
    expect(at("see @src/a")).toEqual(["file", 4, "src/a"]);
    expect(at("これ@tip")).toEqual(["file", 2, "tip"]);
    expect(at("＠tip")).toEqual(["file", 0, "tip"]);
    expect(at("@abc def", 3)).toEqual(["file", 0, "ab"]);
  });

  test("ignores addresses, finished mentions and text without one", () => {
    expect(at("me@example")).toBeNull();
    expect(at("@src/a ")).toBeNull();
    expect(at('@"docs/a b.md"')).toBeNull();
    expect(at("hello")).toBeNull();
  });

  test("finds a / only at the start of the message, and not in a path", () => {
    expect(at("/")).toEqual(["skill", 0, ""]);
    expect(at("／rev")).toEqual(["skill", 0, "rev"]);
    expect(at("\n /rev")).toEqual(["skill", 2, "rev"]);
    expect(at("run /rev")).toBeNull();
    expect(at("/usr/bin")).toBeNull();
    expect(at("/review now")).toBeNull();
  });

  test("ignores a mention before the caret, and finds what is typed after it", () => {
    expect(at("@src/a", 6, 6)).toBeNull();
    expect(at("/review", 7, 7)).toBeNull();
    expect(at("@src/a @b", 9, 6)).toEqual(["file", 7, "b"]);
    expect(at("@src/a /b", 9, 6)).toBeNull();
  });
});

test("completeTrigger keeps whitespace around what it writes and puts the caret after it", () => {
  const complete = (value: string, caret: number, text: string) =>
    completeTrigger(value, findTrigger(value, { at: caret, typedFrom: 0 })!, text);
  expect(complete("@ti", 3, "@a/Tip.ts")).toEqual({ value: "@a/Tip.ts ", caret: 10 });
  expect(complete("これ@ti", 5, "@Tip.ts")).toEqual({ value: "これ @Tip.ts ", caret: 11 });
  expect(complete("see @ti now", 7, "@Tip.ts")).toEqual({ value: "see @Tip.ts now", caret: 12 });
  expect(complete("@tiを直す", 3, "@Tip.ts")).toEqual({ value: "@Tip.ts を直す", caret: 8 });
});

const text = (value: string): PromptPart => ({ _tag: "Text", text: value });
const mention = (kind: "file" | "directory" | "skill", value: string) =>
  ({ _tag: "Mention", kind, text: value }) as const;

describe("parsePrompt", () => {
  const parse = (value: string, ...picked: ReadonlyArray<string>) => parsePrompt(value, new Set(picked));

  test("finds the leading skill, files and folders", () => {
    expect(parse('/review @src/a.ts と @"docs/a b.md"\n@src/ を')).toEqual([
      mention("skill", "/review"),
      text(" "),
      mention("file", "@src/a.ts"),
      text(" と "),
      mention("file", '@"docs/a b.md"'),
      text("\n"),
      mention("directory", "@src/"),
      text(" を"),
    ]);
  });

  test("leaves packages, addresses, paths and a later / as text, unless the file was picked", () => {
    for (const value of ["@effect/ui を使う", "me@example.com", "/usr/bin を見て", "run /review", "これ@a.ts"]) {
      expect(parse(value)).toEqual([text(value)]);
    }
    expect(parse("@Makefile を", "@Makefile")).toEqual([mention("file", "@Makefile"), text(" を")]);
    expect(parse("")).toEqual([]);
  });
});

test("formatPrompt is parsePrompt's inverse, and keeps a mention apart from text that touches it", () => {
  const value = "/review @src/a.ts と\n@src/ ";
  expect(formatPrompt(parsePrompt(value, new Set()))).toBe(value);
  expect(formatPrompt([text("見て"), mention("file", "@a.ts"), mention("file", "@b.ts"), text("を")])).toBe(
    "見て @a.ts @b.ts を",
  );
});

test("tidyParts joins text and turns a skill that no longer starts the message into text", () => {
  expect(tidyParts([text(" "), mention("skill", "/a"), text(""), text("b"), text("c")])).toEqual([
    text(" "),
    mention("skill", "/a"),
    text("bc"),
  ]);
  expect(tidyParts([text("x"), mention("skill", "/a"), text(" b")])).toEqual([text("x/a b")]);
  expect(tidyParts([mention("file", "@a.ts"), mention("skill", "/a")])).toEqual([mention("file", "@a.ts"), text("/a")]);
});

test("a caret goes from parts to the message and back", () => {
  const parts = [text("見て"), mention("file", "@a.ts"), text("を")];
  expect(caretAfter([text("見")])).toEqual({ at: 1, typedFrom: 0 });
  expect(caretAfter(parts.slice(0, 2))).toEqual({ at: 8, typedFrom: 8 });
  expect(caretAfter(parts)).toEqual({ at: 10, typedFrom: 8 });
  expect(locateCaret(parts, 1)).toEqual({ index: 0, offset: 1 });
  expect(locateCaret(parts, 8)).toEqual({ index: 2, offset: 0 });
  expect(locateCaret(parts, 10)).toEqual({ index: 2, offset: 1 });
  expect(locateCaret(parts.slice(1, 2), 0)).toEqual({ index: 0, offset: 0 });
  expect(locateCaret(parts.slice(1, 2), 5)).toBeNull();
});

test("mentionLabel shortens a path to its last part", () => {
  expect(mentionLabel(mention("file", '@"docs/a b.md"'))).toEqual({ name: "a b.md", title: "docs/a b.md" });
  expect(mentionLabel(mention("directory", "@apps/server/"))).toEqual({ name: "server", title: "apps/server/" });
  expect(mentionLabel(mention("skill", "/review"))).toEqual({ name: "review", title: "/review" });
});

test("matchSkills ranks the start of the name, then the name, then the description", () => {
  const names = (query: string) => matchSkills(sampleSkills, query).map((skill) => skill.name);
  expect(names("")).toEqual(sampleSkills.map((skill) => skill.name));
  expect(names("EFFECT")).toEqual(["effect-ts", "effect-ui"]);
  expect(names("review")).toEqual(["code-review", "security-review", "simplify"]);
  expect(names("zzz")).toEqual([]);
});

test("pathLevels joins the outer folders of a deep path", () => {
  expect(pathLevels("a.ts")).toEqual(["a.ts"]);
  expect(pathLevels("a/b.ts")).toEqual(["a", "b.ts"]);
  expect(pathLevels("a/b/c/d/e/f/g.ts")).toEqual(["a/b", "c", "d", "e", "f", "g.ts"]);
});

const props = (sendKey: "enter" | "mod-enter") => ({
  value: "hello",
  cwd: "/repo",
  provider: "claude" as const,
  sendKey,
  placeholder: "",
  disabled: false,
  variant: "reply" as const,
});
const PromptInputTest = PromptInput.pipe(Component.provide(promptLayer));

test("PromptInput submits on Cmd/Ctrl+Enter and leaves Enter and the input method's keys to the text box", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(PromptInputTest, props("mod-enter"));
    s.expectMount(shownPrompt("hello"));
    s.keydown(textBox, "Enter").expectIgnored();
    expect(s.defaultPrevented).toBe(false);
    s.keydown(textBox, "Enter", { meta: true, composing: true }).expectIgnored();
    s.keydown(textBox, "Enter", { meta: true }).emitted(PromptInputEvents.Submitted());
    expect(s.defaultPrevented).toBe(true);
    s.keydown(textBox, "Enter", { ctrl: true }).emitted(PromptInputEvents.Submitted());
  }).pipe(Effect.scoped, Effect.runSync);
});

test("PromptInput submits on Enter when that is the send key, but not on Shift+Enter or while composing", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(PromptInputTest, props("enter"));
    s.expectMount(shownPrompt("hello"));
    s.keydown(textBox, "Enter", { shift: true }).expectIgnored();
    s.keydown(textBox, "Enter", { composing: true }).expectIgnored();
    s.keydown(textBox, "Enter").emitted(PromptInputEvents.Submitted());
  }).pipe(Effect.scoped, Effect.runSync);
});

/** A composer with Enter as its send key, so a picking Enter that also sent would show in `sent`. */
const playComposer = Effect.fnUntraced(function* (queries: typeof promptLayer = promptLayer) {
  const sent: Array<string> = [];
  const Composer = ThreadComposerNoDeps.pipe(
    Component.provide(
      Layer.mergeAll(
        SendTurn.toLayer(({ message }) =>
          Effect.sync(() => {
            sent.push(message.text);
            return { turnId: "turn-1" };
          }),
        ),
        InterruptThread.toLayer(() => Effect.die("unused")),
        SetModel.toLayer(() => Effect.die("unused")),
        SetEffort.toLayer(() => Effect.die("unused")),
        queries,
        attachmentsLayer,
      ),
    ),
  );
  const play = yield* HtmlPlay.make(Composer, {
    threadId: "t1",
    cwd: "/repo",
    provider: "claude",
    status: "idle",
    model: "default",
    effort: "high",
    connected: true,
    sendKey: "enter",
  });
  const draft = () => play.root.model()?.draft;
  const type = (value: string) => play.mounted(EditPrompt, typedPrompt(value));
  return { play, sent, draft, type };
});

const run = <A, E>(effect: Effect.Effect<A, E, Scope.Scope | TestHost.TestHost>) =>
  effect.pipe(Effect.scoped, Effect.provide(TestHost.layer()), Effect.runPromise);

test("the @ menu moves with the arrow keys, wraps, and writes the picked file with Enter or Tab", () =>
  run(
    Effect.gen(function* () {
      const { play, sent, draft, type } = yield* playComposer();
      yield* type("見て@apps/server");
      yield* play.expect(option(/^server/)).toHaveAttribute("aria-selected", "true");
      yield* play.keydown(textBox, "ArrowUp");
      yield* play.expect(option(/^Http.ts/)).toHaveAttribute("aria-selected", "true");
      yield* play.keydown(textBox, "ArrowDown");
      yield* play.expect(option(/^server/)).toHaveAttribute("aria-selected", "true");

      yield* play.keydown(textBox, "Enter", { composing: true });
      yield* play.expectIgnored();
      expect(draft()).toBe("見て@apps/server");
      yield* play.keydown(textBox, "Enter");
      expect(draft()).toBe("見て @apps/server/ ");
      yield* play.expect(option(/^server/)).toBeAbsent();
      expect(sent).toEqual([]);

      yield* type("見て @design");
      yield* play.keydown(textBox, "Tab");
      expect(draft()).toBe('見て @"docs/design notes.md" ');
      yield* play.keydown(textBox, "Enter");
      expect(sent).toEqual(['見て @"docs/design notes.md"']);
    }),
  ));

test("the / menu picks a skill by click, and Escape closes it until another is typed", () =>
  run(
    Effect.gen(function* () {
      const { play, draft, type } = yield* playComposer();
      yield* type("/rev");
      yield* play.click(option(/^security-review/));
      expect(draft()).toBe("/security-review ");

      yield* type("/");
      yield* play.expect(option(/^simplify/)).toExist();
      yield* play.keydown(textBox, "Escape");
      yield* play.expect(option(/^simplify/)).toBeAbsent();
      yield* type("/s");
      yield* play.expect(option(/^simplify/)).toBeAbsent();
      yield* type("");
      yield* type("/s");
      yield* play.expect(option(/^simplify/)).toExist();
    }),
  ));

test("a picked suggestion reaches the editor with its caret", () =>
  run(
    Effect.gen(function* () {
      const { play, type } = yield* playComposer();
      yield* type("見て @design");
      yield* play.keydown(textBox, "Enter");
      const value = '見て @"docs/design notes.md" ';
      yield* play.expectMount(
        EditPrompt({
          value,
          pick: { id: 1, text: '@"docs/design notes.md"', value, caret: value.length },
          provider: "claude",
        }),
      );
    }),
  ));

test("a space picks a file or skill typed in full, and otherwise stays the text box's", () =>
  run(
    Effect.gen(function* () {
      const { play, draft, type } = yield* playComposer();
      yield* type("/simplif");
      yield* play.keydown(textBox, " ");
      yield* play.expectIgnored();
      yield* type("/simplify");
      yield* play.keydown(textBox, " ");
      expect(draft()).toBe("/simplify ");
      yield* type("見て @package.json");
      yield* play.keydown(textBox, " ");
      expect(draft()).toBe("見て @package.json ");
    }),
  ));

test("a menu with nothing to pick says why and leaves Enter to the composer", () =>
  run(
    Effect.gen(function* () {
      const { play, sent, type } = yield* playComposer();
      yield* type("@zzz");
      yield* play.expect(Locator.text("一致するファイルやフォルダはありません")).toExist();
      yield* play.keydown(textBox, "Enter");
      expect(sent).toEqual(["@zzz"]);
    }),
  ));

test("the / menu shows why the skills could not be read", () =>
  run(
    Effect.gen(function* () {
      const { play, type } = yield* playComposer(promptFailingLayer("claude not found"));
      yield* type("/");
      yield* play.expect(Locator.text("claude not found")).toExist();
    }),
  ));

test("the @ menu closes when the caret leaves what is typed, and moving it back does not open it", () =>
  run(
    Effect.gen(function* () {
      const { play, type } = yield* playComposer();
      const move = (at: number | null) =>
        play.mounted(EditPrompt, PromptEditorEvent.MovedCaret({ caret: at === null ? null : { at, typedFrom: 0 } }));
      const value = "見て @apps/server";
      yield* type(value);
      yield* play.expect(option(/^server/)).toExist();
      yield* move(value.length);
      yield* play.expect(option(/^server/)).toExist();
      yield* move(1);
      yield* play.expect(option(/^server/)).toBeAbsent();
      yield* move(value.length);
      yield* play.expect(option(/^server/)).toBeAbsent();

      yield* type(`${value}/`);
      yield* play.expect(HtmlLocator.role("listbox")).toExist();
      yield* move(null);
      yield* play.expect(HtmlLocator.role("listbox")).toBeAbsent();
    }),
  ));
