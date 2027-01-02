import { Effect, Stream } from "effect";

/** How long the place where something was copied says so. */
const COPIED_FOR = "1600 millis";

/** `message`, once that is over. */
export const afterCopied = <Message>(message: Message): Stream.Stream<Message> =>
  Stream.fromEffect(Effect.as(Effect.sleep(COPIED_FOR), message));
