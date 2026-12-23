import { Effect } from "effect";
import { HttpClient, HttpClientError, HttpClientRequest } from "effect/http";
import { HttpApiClient } from "effect/http-api";
import { Api, LOGIN_CODE_FRAGMENT } from "@hiramake/protocol";
import { reconnectSchedule } from "./HiramakeEvents";
import type { ServerConnection } from "./ServerConnection";

/** The server's token, kept for the page's reloads and the other tabs. A server that restarts has a new one. */
const STORAGE_KEY = "hiramake:token";

const reload = Effect.sync(() => location.reload());

/** The login code the page was opened with, which it takes out of the address bar and the history. */
const takeLoginCode = Effect.sync(() => {
  if (!location.hash.startsWith(LOGIN_CODE_FRAGMENT)) return null;
  const code = location.hash.slice(LOGIN_CODE_FRAGMENT.length);
  history.replaceState(null, "", `${location.pathname}${location.search}`);
  return code;
});

const isRefusal = (error: unknown): boolean =>
  HttpClientError.isHttpClientError(error) && error.response?.status === 401;

export interface Session {
  readonly connection: ServerConnection["Service"];
  readonly homeDir: string;
}

/**
 * Logs the page in to the server at `url`: with the code it was opened with, or else with the token of an earlier
 * login. Null when it has neither, or the server takes neither. Waits for a server that does not answer yet.
 */
export const openSession = Effect.fnUntraced(function* (url: string) {
  const code = yield* takeLoginCode;
  if (code !== null) {
    const client = yield* HttpApiClient.make(Api, {
      transformClient: HttpClient.mapRequest(HttpClientRequest.prependUrl(url)),
    });
    yield* client.login({ payload: { code } }).pipe(
      Effect.tap(({ token }) => Effect.sync(() => localStorage.setItem(STORAGE_KEY, token))),
      // One that was used before, as when the page is opened from the history: an earlier token may still do.
      Effect.catchTag("InvalidLoginCode", () => Effect.void),
      Effect.retry(reconnectSchedule),
    );
  }

  const token = localStorage.getItem(STORAGE_KEY);
  if (token === null) return null;
  const forget = Effect.sync(() => {
    // Another tab may have logged in anew since.
    if (localStorage.getItem(STORAGE_KEY) === token) localStorage.removeItem(STORAGE_KEY);
  });
  const client = yield* HttpApiClient.make(Api, {
    transformClient: HttpClient.mapRequest((request) =>
      request.pipe(HttpClientRequest.prependUrl(url), HttpClientRequest.bearerToken(token)),
    ),
  });
  return yield* client.getHost().pipe(
    Effect.retry({ schedule: reconnectSchedule, while: (error) => !isRefusal(error) }),
    Effect.map(({ homeDir }): Session => ({
      connection: { url, token, refused: forget.pipe(Effect.andThen(reload)) },
      homeDir,
    })),
    Effect.catch(() => forget.pipe(Effect.as(null))),
  );
});

/**
 * Loads the page again when it can log in anew: when another tab got a token other than `current`, which is then the
 * only good one, or when a URL with a login code is opened in this tab, which by itself does not load the page.
 */
export const followLogins = (current: string | null) =>
  Effect.sync(() => {
    window.addEventListener("storage", ({ key, newValue }) => {
      if (key === STORAGE_KEY && newValue !== null && newValue !== current) location.reload();
    });
    window.addEventListener("hashchange", () => {
      if (location.hash.startsWith(LOGIN_CODE_FRAGMENT)) location.reload();
    });
  });
