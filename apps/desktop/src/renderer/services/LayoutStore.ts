import { Effect, Option, Schema } from "effect";
import { Command } from "effect/ui";
import { defaultLayout, Layout } from "../state/Layout";

const STORAGE_KEY = "hiramake:layout";

const LayoutJson = Schema.fromJsonString(Layout);
const decode = Schema.decodeUnknownOption(LayoutJson);
const encode = Schema.encodeSync(LayoutJson);

/** The layout the app last had, or the default one when none is saved or it doesn't parse. */
export const loadLayout = (): Layout =>
  Option.getOrElse(decode(localStorage.getItem(STORAGE_KEY)), () => defaultLayout);

/** Keeps the layout for the next start. */
export class SaveLayout extends Command.Service<SaveLayout>()("hiramake/desktop/SaveLayout", {
  args: { layout: Layout },
}) {
  static readonly layer = this.toLayer(({ layout }) =>
    Effect.sync(() => localStorage.setItem(STORAGE_KEY, encode(layout))),
  );
}
