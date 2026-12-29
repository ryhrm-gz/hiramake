import type { Terminal as XTerm } from "@xterm/xterm";
import { Context, Effect, type Scope, Stream, SubscriptionRef } from "effect";

/**
 * The terminals that the page draws, by their ids, for what has to stand at something in one of them. A Reference, so
 * neither side needs a Layer for it.
 */
const ShownTerminals = Context.Reference<SubscriptionRef.SubscriptionRef<ReadonlyMap<string, XTerm>>>(
  "hiramake/web/ShownTerminals",
  { defaultValue: () => Effect.runSync(SubscriptionRef.make<ReadonlyMap<string, XTerm>>(new Map())) },
);

/** Tells that `term` draws the terminal, until the scope closes. */
export const tellShownTerminal = (terminalId: string, term: XTerm): Effect.Effect<void, never, Scope.Scope> =>
  Effect.acquireRelease(
    Effect.tap(ShownTerminals, (shown) =>
      SubscriptionRef.update(shown, (terminals) => new Map(terminals).set(terminalId, term)),
    ),
    (shown) =>
      SubscriptionRef.update(shown, (terminals) =>
        // Unless another has taken its place.
        terminals.get(terminalId) === term
          ? new Map([...terminals].filter(([other]) => other !== terminalId))
          : terminals,
      ),
  ).pipe(Effect.asVoid);

/** What draws the terminal, now and whenever that is another. */
export const shownTerminal = (terminalId: string): Stream.Stream<XTerm | undefined> =>
  Stream.unwrap(
    Effect.map(ShownTerminals, (shown) =>
      SubscriptionRef.changes(shown).pipe(
        Stream.map((terminals) => terminals.get(terminalId)),
        Stream.changes,
      ),
    ),
  );
