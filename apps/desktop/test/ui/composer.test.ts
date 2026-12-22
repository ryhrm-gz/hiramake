import { expect, test } from "bun:test";
import { defaultSettings } from "@hiramake/protocol";
import { Effect } from "effect";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { CommandError, InterruptThread, SendTurn, SetEffort, SetModel } from "../../src/renderer/services/Commands";
import { sampleProviderCatalog } from "../../src/renderer/fixtures/workspace";
import { SelectMenu } from "../../src/renderer/components/kit/SelectMenu";
import { PromptInput } from "../../src/renderer/components/thread/PromptInput";
import { PromptInputEvents } from "../../src/renderer/components/thread/lib/PromptInputModel";
import { ThreadComposerEvents, ThreadComposerNoDeps } from "../../src/renderer/components/thread/Composer";
import { childProps, pick, selectValues, selectedValue } from "./lib/scene";

test("ThreadComposer sends the draft, emits Failed/ClearedError, and clears the draft on success", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(ThreadComposerNoDeps, {
      threadId: "t1",
      cwd: "/repo",
      provider: "claude",
      status: "idle",
      model: "default",
      effort: "high",
      connected: true,
    });
    const sendBtn = HtmlLocator.role("button", { name: "送信" });

    expect(childProps(s, PromptInput)).toMatchObject({ cwd: "/repo", provider: "claude", variant: "reply" });
    s.expect(sendBtn)
      .toBeDisabled()
      .childEmit(PromptInput, PromptInputEvents.Updated({ value: "Inspect src/index.ts" }))
      .expect(sendBtn)
      .toBeDisabled(false)
      .childEmit(PromptInput, PromptInputEvents.Submitted())
      .expectExact(SendTurn)
      .emitted(ThreadComposerEvents.ClearedError());
    expect(s.pending[0]?.command.args).toEqual({ threadId: "t1", message: { text: "Inspect src/index.ts" } });
    expect(childProps(s, PromptInput).disabled).toBe(true);
    s.resolve(SendTurn, { turnId: "turn-1" });
    expect(childProps(s, PromptInput).value).toBe("");

    s.childEmit(PromptInput, PromptInputEvents.Updated({ value: "Keep on failure" }))
      .click(sendBtn)
      .expectExact(SendTurn)
      .emitted(ThreadComposerEvents.ClearedError())
      .fail(SendTurn, new CommandError({ message: "send failed" }))
      .emitted(ThreadComposerEvents.Failed({ message: "send failed" }));
    expect(childProps(s, PromptInput).value).toBe("Keep on failure");
  }).pipe(Effect.scoped, Effect.runSync);
});

test("ThreadComposer supports interrupt with no session controls", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(ThreadComposerNoDeps, {
      threadId: "t1",
      cwd: "/repo",
      provider: "claude",
      status: "running",
      model: "default",
      effort: "high",
      connected: true,
    });
    s.click(HtmlLocator.role("button", { name: "中断" }))
      .expectExact(InterruptThread)
      .emitted(ThreadComposerEvents.ClearedError());
    expect(s.pending[0]?.command.args).toEqual({ threadId: "t1" });
    s.resolve(InterruptThread, { threadId: "t1" })
      .expect(HtmlLocator.role("button", { name: "Stop Thread" }))
      .toBeAbsent()
      .expect(HtmlLocator.role("button", { name: "Resume Thread" }))
      .toBeAbsent();
  }).pipe(Effect.scoped, Effect.runSync);
});

test("ThreadComposer switches model via composer select without Permission mode", () => {
  Effect.gen(function* () {
    const claudeCatalog = sampleProviderCatalog.find((p) => p.provider === "claude")!;
    const s = yield* HtmlScene.make(ThreadComposerNoDeps, {
      threadId: "t1",
      cwd: "/repo",
      provider: "claude",
      status: "idle",
      model: "claude-opus-5-5",
      effort: "high",
      connected: true,
      agentSettings: defaultSettings.agents.claude,
      providerCatalog: claudeCatalog,
    });
    const modelSelect = HtmlLocator.role("combobox", { name: "Model" });

    s.expect(HtmlLocator.role("combobox", { name: "権限モード" }))
      .toBeAbsent()
      .expect(modelSelect)
      .toExist();
    expect(selectedValue(s, "model", "Model")).toBe("opus");
    expect(selectValues(s, "model", "Model")).toEqual(["default", "opus", "sonnet", "haiku"]);

    s.childEmit(SelectMenu, "model", pick("sonnet")).expectExact(SetModel).emitted(ThreadComposerEvents.ClearedError());
    expect(s.pending[0]?.command.args).toEqual({ threadId: "t1", model: "sonnet" });
    s.resolve(SetModel, { model: "sonnet" });
  }).pipe(Effect.scoped, Effect.runSync);
});

test("ThreadComposer keeps hidden current model selectable and disables model/effort selects while running", () => {
  const claudeCatalog = sampleProviderCatalog.find((p) => p.provider === "claude")!;
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(ThreadComposerNoDeps, {
      threadId: "t1",
      cwd: "/repo",
      provider: "claude",
      status: "idle",
      model: "claude-opus-5-5",
      effort: "high",
      connected: true,
      agentSettings: { permissionMode: "default", defaultModel: null, defaultEffort: null, visibleModels: ["sonnet"] },
      providerCatalog: claudeCatalog,
    });
    const modelSelect = HtmlLocator.role("combobox", { name: "Model" });
    const effortSelect = HtmlLocator.role("combobox", { name: "Effort" });
    expect(selectValues(s, "model", "Model")).toEqual(["claude-opus-5-5", "sonnet"]);
    expect(selectedValue(s, "model", "Model")).toBe("claude-opus-5-5");
    expect(selectedValue(s, "effort", "Effort")).toBe("high");
    s.expect(modelSelect)
      .toBeDisabled(false)
      .expect(effortSelect)
      .toBeDisabled(false)
      .childEmit(SelectMenu, "effort", pick("xhigh"))
      .expectExact(SetEffort)
      .emitted(ThreadComposerEvents.ClearedError());
    expect(s.pending[0]?.command.args).toEqual({ threadId: "t1", effort: "xhigh" });
    s.resolve(SetEffort, { effort: "xhigh" })
      .props({
        threadId: "t1",
        cwd: "/repo",
        provider: "claude",
        status: "running",
        model: "claude-opus-5-5",
        effort: "xhigh",
        connected: true,
        agentSettings: {
          permissionMode: "default",
          defaultModel: null,
          defaultEffort: null,
          visibleModels: ["sonnet"],
        },
        providerCatalog: claudeCatalog,
      })
      .expect(modelSelect)
      .toBeDisabled()
      .expect(effortSelect)
      .toBeDisabled();
  }).pipe(Effect.scoped, Effect.runSync);
});

test("ThreadComposer keeps what is written during a turn, and does not send it", () => {
  const props = {
    threadId: "t1",
    cwd: "/repo",
    provider: "claude",
    status: "running",
    model: "default",
    effort: "high",
    connected: true,
  } as const;
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(ThreadComposerNoDeps, props);
    s.childEmit(PromptInput, PromptInputEvents.Updated({ value: "And then this" }))
      .childEmit(PromptInput, PromptInputEvents.Submitted())
      .expectNone();
    expect(childProps(s, PromptInput)).toMatchObject({ value: "And then this", disabled: false });
    s.props({ ...props, status: "idle", connected: false })
      .childEmit(PromptInput, PromptInputEvents.Submitted())
      .expectNone()
      .props({ ...props, status: "idle" })
      .childEmit(PromptInput, PromptInputEvents.Submitted())
      .emitted(ThreadComposerEvents.ClearedError())
      .expectExact(SendTurn);
    expect(s.pending[0]?.command.args).toEqual({ threadId: "t1", message: { text: "And then this" } });
    s.resolve(SendTurn, { turnId: "turn-1" });
  }).pipe(Effect.scoped, Effect.runSync);
});

test("ThreadComposer reports a model, an effort and an interrupt that did not go through", () => {
  const props = {
    threadId: "t1",
    cwd: "/repo",
    provider: "claude",
    status: "idle",
    model: "opus",
    effort: "high",
    connected: true,
    agentSettings: defaultSettings.agents.claude,
    providerCatalog: sampleProviderCatalog.find((p) => p.provider === "claude")!,
  } as const;
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(ThreadComposerNoDeps, props);
    s.childEmit(SelectMenu, "model", pick("sonnet"))
      .emitted(ThreadComposerEvents.ClearedError())
      .fail(SetModel, new CommandError({ message: "no such model" }))
      .emitted(ThreadComposerEvents.Failed({ message: "no such model" }))
      .childEmit(SelectMenu, "effort", pick("low"))
      .emitted(ThreadComposerEvents.ClearedError())
      .fail(SetEffort, new CommandError({ message: "no such effort" }))
      .emitted(ThreadComposerEvents.Failed({ message: "no such effort" }))
      // The effort it already has is not set again
      .childEmit(SelectMenu, "effort", pick("high"))
      .expectNone()
      .props({ ...props, status: "running" })
      .click(HtmlLocator.role("button", { name: "中断" }))
      .emitted(ThreadComposerEvents.ClearedError())
      .fail(InterruptThread, new CommandError({ message: "gone" }))
      .emitted(ThreadComposerEvents.Failed({ message: "gone" }))
      .expect(HtmlLocator.role("button", { name: "中断" }))
      .toBeDisabled(false);
  }).pipe(Effect.scoped, Effect.runSync);
});
