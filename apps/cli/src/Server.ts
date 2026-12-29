import { Config, Context, Effect, flow, Layer, Option, Schema } from "effect";
import { CliError } from "effect/cli";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import { HttpApiClient } from "effect/http-api";
import { CLI_ENV, CliApi } from "@hiramake/protocol/cli";

/** It ends the command with this message on stderr, and exit code 1. */
export class HrmkError extends Schema.TaggedError<HrmkError>()("HrmkError", { message: Schema.String }) {
  override readonly [CliError.userMessage] = this.message;
}

export const environment = Config.all({
  url: Config.option(Config.String(CLI_ENV.url)),
  token: Config.option(Config.String(CLI_ENV.token)),
}).pipe(Effect.orDie);

/** Bun gives up on an answer after five minutes, which the teardown of a worktree alone may take. */
export const withoutTimeout: BunFetchRequestInit = { timeout: false };

/** The server that started the agent or terminal this runs in. */
export class Server extends Context.Service<Server, HttpApiClient.ForApi<typeof CliApi>>()("hiramake/cli/Server") {
  static readonly layer = Layer.effect(
    Server,
    Effect.gen(function* () {
      const { url, token } = yield* environment;
      if (Option.isNone(url) || Option.isNone(token)) {
        return yield* new HrmkError({
          message: "Run hrmk inside a hiramake thread or terminal",
        });
      }
      return yield* HttpApiClient.make(CliApi, {
        transformClient: HttpClient.mapRequest(
          flow(HttpClientRequest.prependUrl(url.value), HttpClientRequest.bearerToken(token.value)),
        ),
      });
    }),
  ).pipe(
    Layer.provide(FetchHttpClient.layer),
    Layer.provideMerge(Layer.succeed(FetchHttpClient.RequestInit, withoutTimeout)),
  );
}

export interface Failure {
  readonly _tag: string;
  readonly message: string;
}

/** Why a request to the server failed, to an agent as well as to the user. */
export const reasonOf = ({ _tag, message }: Failure): HrmkError => {
  switch (_tag) {
    case "CommandFailed":
    case "CallerUnknown":
    case "HrmkError":
      return new HrmkError({ message });
    case "HttpClientError":
      return new HrmkError({ message: `Cannot connect to hiramake: ${message}` });
    default:
      return new HrmkError({ message: `Cannot read response from hiramake: ${message}` });
  }
};

/** Asks the server, and ends the command with the reason if that fails. */
export const ask = <A, E extends Failure>(
  request: (server: Server["Service"]) => Effect.Effect<A, E>,
): Effect.Effect<A, HrmkError, Server> => Server.use(request).pipe(Effect.mapError(reasonOf));
