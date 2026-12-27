import { expect, test } from "bun:test";
import { Effect } from "effect";
import { Component } from "effect/ui";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { QueuedMessagesEvents, QueuedMessagesNoDeps } from "../../src/components/thread/QueuedMessages";
import { CommandError, RemoveQueuedMessage, SendQueuedMessage } from "../../src/services/Commands";
import { sampleImage } from "../../src/fixtures/attachments";

const props = {
  threadId: "t1",
  messages: [{ messageId: "q1", text: "Then the README", attachments: [] }],
  running: true,
  connected: true,
};
const button = (name: string) => HtmlLocator.role("button", { name });

test("a queued message can be sent now or taken out, one change at a time", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(QueuedMessagesNoDeps, props);
    s.expect(HtmlLocator.role("list", { name: "キュー" })).toHaveText(/Then the README/);

    s.click(button("追加指示として今すぐ送る")).emitted(QueuedMessagesEvents.ClearedError());
    expect(s.pending[0]?.command.args).toEqual({ threadId: "t1", messageId: "q1" });
    s.expect(button("キューから削除")).toBeDisabled();
    s.fail(SendQueuedMessage, new CommandError({ message: "gone" })).emitted(
      QueuedMessagesEvents.Failed({ message: "gone" }),
    );

    // Held, as the turn before did not complete.
    s.props({ ...props, running: false }).expect(button("送信")).toBeDisabled(false);
    s.click(button("キューから削除")).emitted(QueuedMessagesEvents.ClearedError()).expectExact(RemoveQueuedMessage);
    s.resolve(RemoveQueuedMessage, Component.noop);

    // One with only a file goes by its name.
    s.props({ ...props, messages: [{ messageId: "q2", text: "", attachments: [sampleImage] }] })
      .expect(HtmlLocator.role("list", { name: "キュー" }))
      .toHaveText(new RegExp(sampleImage.name));

    // The prompt of a git action by what it does.
    const commit = { messageId: "q3", text: "# コミット\n\n## 目的", attachments: [], gitAction: "commit" as const };
    s.props({ ...props, messages: [commit] })
      .expect(HtmlLocator.role("listitem"))
      .toHaveText(/コミット$/);

    s.props({ ...props, messages: [{ ...props.messages[0]!, fromThread: "t0" }] })
      .expect(HtmlLocator.role("listitem"))
      .toHaveText(/別のスレッドのエージェントから/);
  }).pipe(Effect.scoped, Effect.runSync);
});
