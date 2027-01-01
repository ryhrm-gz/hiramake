import { expect, test } from "bun:test";
import { Effect } from "effect";
import { HtmlScene } from "effect/ui/html/testing";
import { AppNoDeps } from "../../src/components/app/App";
import { makePane, makePanes, newThreadTab, threadTab } from "../../src/fixtures/panes";
import { makeRepository, makeThread, makeWorkspace, sampleProviderCatalog } from "../../src/fixtures/workspace";
import { CommandError } from "../../src/services/Commands";
import { noOpenTabs } from "../../src/state/OpenTabs";

const path = "/Users/me/hiramake";
const workspace = makeWorkspace({
  lastSeq: 3,
  repositories: new Map([[path, makeRepository(path)]]),
  threads: new Map([
    ["t-claude", makeThread({ threadId: "t-claude", cwd: path, createdSeq: 2 })],
    ["t-antigravity", makeThread({ threadId: "t-antigravity", cwd: path, createdSeq: 3, provider: "antigravity" })],
  ]),
});
const pane = makePane("pane-0", [threadTab("t-claude"), threadTab("t-antigravity"), newThreadTab("new-1")]);
const [claude, antigravity, grok] = [sampleProviderCatalog[0]!, sampleProviderCatalog[1]!, sampleProviderCatalog[2]!];

test("App has the models of an agent that has answered, while the other has not and once it failed", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(AppNoDeps, {
      openTabs: { ...noOpenTabs, panes: { [path]: makePanes(pane) } },
    });
    const propsOf = (key: string) => s.bound.find((child) => child.key === key)?.props;
    const claudeThread = {
      providerCatalog: claude,
      modelsLoading: false,
      mentionable: [
        { provider: "claude", models: [{ label: "Opus 5.5" }, { label: "Sonnet 5.5" }, { label: "Haiku 5.5" }] },
      ],
    };

    s.loaded("workspace", workspace).loaded("providerModels", { provider: "claude" }, claude);
    s.keepPending("providerModels");
    expect(propsOf("t-claude")).toMatchObject(claudeThread);
    expect(propsOf("t-antigravity")).toMatchObject({ providerCatalog: null, modelsLoading: true });
    expect(propsOf("new-1")).toMatchObject({ providerCatalog: [claude], modelsLoading: ["antigravity", "grok"] });

    s.loadFailed("providerModels", { provider: "antigravity" }, new CommandError({ message: "no answer" }));
    expect(propsOf("t-claude")).toMatchObject(claudeThread);
    expect(propsOf("t-antigravity")).toMatchObject({ providerCatalog: null, modelsLoading: false });
    expect(propsOf("new-1")).toMatchObject({ providerCatalog: [claude], modelsLoading: ["grok"] });

    s.loaded("providerModels", { provider: "antigravity" }, antigravity);
    s.loaded("providerModels", { provider: "grok" }, grok);
    expect(propsOf("t-antigravity")).toMatchObject({ providerCatalog: antigravity, modelsLoading: false });
    // What is known stays while it is read again.
    s.loaded("providerModels", { provider: "claude" }, claude, { waiting: true });
    expect(propsOf("t-claude")).toMatchObject({ providerCatalog: claude, modelsLoading: true });
    expect(propsOf("new-1")).toMatchObject({ providerCatalog: sampleProviderCatalog, modelsLoading: ["claude"] });
  }).pipe(Effect.scoped, Effect.runSync);
});
