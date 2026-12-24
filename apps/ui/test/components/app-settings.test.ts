import { expect, test } from "bun:test";
import { Effect } from "effect";
import { HtmlScene } from "effect/ui/html/testing";
import { AppNoDeps } from "../../src/components/app/App";
import { AppMessage } from "../../src/components/app/lib/AppModel";
import { WorktreeViewNoDeps } from "../../src/components/app/WorktreeView";
import { NewThreadPanel } from "../../src/components/thread/NewThreadPanel";
import { sampleProviderCatalog } from "../../src/fixtures/workspace";
import { makeProject, makeWorkspace } from "./lib/builders";
import { childProps } from "./lib/scene";

test("App takes on the send key picked in the settings", () => {
  const workspace = makeWorkspace({
    lastSeq: 2,
    projects: new Map([["/Users/me/hiramake", makeProject("/Users/me/hiramake")]]),
  });
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(AppNoDeps, {});
    s.loaded("workspace", workspace).loaded("providerModels", { providers: sampleProviderCatalog });

    const composerId = childProps(s, WorktreeViewNoDeps).activeKey!;
    expect(childProps(s, NewThreadPanel, composerId).sendKey).toBe("mod-enter");
    s.subscription("send-key", AppMessage.ChangedSendKey({ sendKey: "enter" }));
    expect(childProps(s, NewThreadPanel, composerId).sendKey).toBe("enter");
  }).pipe(Effect.scoped, Effect.runSync);
});
