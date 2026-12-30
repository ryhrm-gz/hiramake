import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import type { NetworkInterfaceInfo } from "node:os";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connect as tlsConnect } from "node:tls";
import { BunServices } from "@effect/platform-bun";
import { Duration, Effect, Layer } from "effect";
import { HttpServer } from "effect/http";
import { TestClock } from "effect/testing";
import type { MobileState, Paired, Pairing, PushAddress } from "@hiramake/protocol";
import * as RequestGuard from "../src/http/RequestGuard";
import { addressesOf } from "../src/mobile/addresses";
import { providerToken, type PushMessage, sendPush } from "../src/mobile/apns";
import { MobileAccess } from "../src/mobile/MobileAccess";
import { loadIdentity } from "../src/mobile/MobileIdentity";
import { MobileListener } from "../src/mobile/MobileListener";
import { MobilePush, PushOutlet } from "../src/mobile/MobilePush";
import { EventStore } from "../src/store/EventStore";
import { testServer, testServices } from "./server";

const TOKEN = "the-token";
const web = mkdtempSync(join(tmpdir(), "hiramake-mobile-web-"));
beforeAll(() => {
  mkdirSync(join(web, "static"));
  writeFileSync(join(web, "index.html"), "<!doctype html><title>hiramake</title>");
});
afterAll(() => rmSync(web, { recursive: true, force: true }));

const freePort = () => {
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response() });
  const { port } = server;
  void server.stop(true);
  return port!;
};

interface Asked {
  readonly method?: string;
  readonly token?: string;
  readonly body?: unknown;
  readonly headers?: Record<string, string>;
}

const ask = (url: string, { method = "GET", token, body, headers }: Asked = {}) =>
  fetch(url, {
    method,
    headers: {
      ...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
      ...(body === undefined ? {} : { "content-type": "application/json" }),
      ...headers,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    tls: { rejectUnauthorized: false },
  });

const json = async <A>(answer: Promise<Response>): Promise<A> => {
  const response = await answer;
  expect(response.status).toBe(200);
  return (await response.json()) as A;
};

/** Runs `use` with the URL on this machine and that for phones. */
const withServers = (use: (local: string, phones: string) => Promise<void>, port = freePort()) =>
  Effect.gen(function* () {
    const local = yield* HttpServer.addressFormattedWith(Effect.succeed);
    yield* Effect.promise(() => use(local, `https://127.0.0.1:${port}`));
  }).pipe(
    Effect.provide(
      MobileListener.layer({ web, hostname: "127.0.0.1" }).pipe(
        Layer.provideMerge(
          testServer(
            { mobilePort: port },
            RequestGuard.layer({ tokens: Effect.succeed([TOKEN]), webOrigin: undefined, hostname: "127.0.0.1" }),
          ),
        ),
      ),
    ),
    Effect.runPromise,
  );

const until = async (local: string, status: MobileState["status"]): Promise<MobileState> => {
  for (;;) {
    const state = await json<MobileState>(ask(`${local}/mobile`, { token: TOKEN }));
    if (state.status === status) return state;
    await Bun.sleep(20);
  }
};

const turnOn = async (local: string) => {
  await json(ask(`${local}/mobile`, { method: "PUT", token: TOKEN, body: { enabled: true } }));
  return until(local, "ready");
};

const startPairing = async (local: string) => {
  const { link, expiresAt } = await json<Pairing>(ask(`${local}/mobile/pairing`, { method: "POST", token: TOKEN }));
  return { link: new URL(link), expiresAt };
};

const pair = async (local: string, phones: string, name = "My iPhone") => {
  const { link } = await startPairing(local);
  const code = link.searchParams.get("code");
  return json<Paired>(ask(`${phones}/device/pair`, { method: "POST", body: { code, name } }));
};

const certificateOf = (port: number) =>
  new Promise<string>((resolve, reject) => {
    const socket = tlsConnect({ port, host: "127.0.0.1", rejectUnauthorized: false }, () => {
      const { raw } = socket.getPeerCertificate();
      socket.destroy();
      resolve(new Bun.CryptoHasher("sha256").update(raw).digest("base64url"));
    });
    socket.on("error", reject);
  });

test("a phone is let in with the link once, and then does what the user can but not what is this machine's", () => {
  const port = freePort();
  return withServers(async (local, phones) => {
    expect((await json<MobileState>(ask(`${local}/mobile`, { token: TOKEN }))).status).toBe("off");
    await expect(ask(phones)).rejects.toThrow();
    expect((await turnOn(local)).devices).toEqual([]);

    expect(await (await ask(phones)).text()).toContain("<title>hiramake</title>");
    expect((await ask(`${phones}/host`)).status).toBe(401);
    // The token of this machine is none there.
    expect((await ask(`${phones}/host`, { token: TOKEN })).status).toBe(401);

    const { link } = await startPairing(local);
    expect(link.protocol).toBe("hiramake:");
    expect(link.host).toBe("pair");
    expect(link.searchParams.get("port")).toBe(String(port));
    expect(link.searchParams.getAll("host").some((host) => host.endsWith(".local"))).toBe(true);
    expect(link.searchParams.get("key")).toBe(await certificateOf(port));

    const guess = { method: "POST", body: { code: "guess", name: "Other" } };
    expect((await ask(`${phones}/device/pair`, guess)).status).toBe(403);
    const body = { code: link.searchParams.get("code"), name: "  My \n iPhone " };
    const paired = await json<Paired>(ask(`${phones}/device/pair`, { method: "POST", body }));
    expect(paired.token).toMatch(/^[0-9a-f]{64}$/);
    expect((await ask(`${phones}/device/pair`, { method: "POST", body })).status).toBe(403);
    const { devices } = await json<MobileState>(ask(`${local}/mobile`, { token: TOKEN }));
    expect(devices).toMatchObject([{ deviceId: paired.deviceId, name: "My iPhone" }]);
    expect(JSON.stringify(devices)).not.toContain(paired.token);

    const { token } = paired;
    expect((await ask(`${phones}/host`, { token })).status).toBe(200);
    // Nor is the phone's one here.
    expect((await ask(`${local}/host`, { token })).status).toBe(401);
    for (const path of ["/mobile", "/%6dobile", "//mobile", "/mobile/", "/MOBILE", "/cli/status", "/mcp"]) {
      expect((await ask(phones + path, { token })).status).toBe(403);
    }
    expect((await ask(`${phones}/host/pick-directory`, { method: "POST", token })).status).toBe(403);
    // Which of its apps may use hiramake is a setting as any other.
    expect((await ask(`${phones}/mcp-connections`, { token })).status).toBe(200);
    expect((await ask(`${phones}/host`, { token, headers: { origin: "https://evil.example" } })).status).toBe(403);

    // The page it opens gets its token, never that of this machine.
    const { code } = await json<{ code: string }>(ask(`${phones}/login-codes`, { method: "POST", token }));
    expect(await json<{ token: string }>(ask(`${phones}/login`, { method: "POST", body: { code } }))).toEqual({
      token,
    });
  }, port);
});

test("a phone that is removed is cut off at once, and the others stay in", () =>
  withServers(async (local, phones) => {
    await turnOn(local);
    const first = await pair(local, phones, "First");
    const second = await pair(local, phones, "Second");
    const events = (await ask(`${phones}/events`, { token: first.token })).body!.getReader();
    expect(new TextDecoder().decode((await events.read()).value)).toContain("Snapshot");

    const left = await json<MobileState>(
      ask(`${local}/mobile/devices/${first.deviceId}`, { method: "DELETE", token: TOKEN }),
    );
    expect(left.devices.map(({ name }) => name)).toEqual(["Second"]);
    const ended = (async () => {
      try {
        while (!(await events.read()).done);
      } catch {
        // Cut off, which ends it too.
      }
      return "over";
    })();
    expect(await Promise.race([ended, Bun.sleep(3_000).then(() => "still open")])).toBe("over");
    await until(local, "ready");
    const statusOf = (token: string) => ask(`${phones}/host`, { token }).then(({ status }) => status);
    expect(await statusOf(first.token)).toBe(401);
    expect(await statusOf(second.token)).toBe(200);

    expect((await ask(`${phones}/device`, { method: "DELETE", token: second.token })).status).toBe(204);
    expect((await json<MobileState>(ask(`${local}/mobile`, { token: TOKEN }))).devices).toEqual([]);
  }));

test("what a phone reads comes compressed, but not the events, nor an answer with a token", () =>
  withServers(async (local, phones) => {
    await turnOn(local);
    const { token } = await pair(local, phones);
    const root = mkdtempSync(join(tmpdir(), "hiramake-folders-"));
    for (let i = 0; i < 50; i++) mkdirSync(join(root, `folder-${i}`));
    const path = `/host/folders?path=${encodeURIComponent(root)}`;
    const here = await ask(local + path, { token: TOKEN });
    const there = await ask(phones + path, { token });
    rmSync(root, { recursive: true, force: true });
    expect(here.headers.get("content-encoding")).toBeNull();
    expect(there.headers.get("content-encoding")).toBe("gzip");
    const folders = await here.text();
    expect(folders).toContain("folder-49");
    expect(await there.text()).toBe(folders);

    for (const [stream, first] of [
      ["/events", "Snapshot"],
      ["/notifications", "WaitingThreads"],
    ] as const) {
      const response = await ask(phones + stream, { token });
      expect(response.headers.get("content-encoding")).toBeNull();
      let read = "";
      for await (const chunk of response.body!) {
        read += new TextDecoder().decode(chunk);
        if (read.includes(first)) break;
      }
      expect(read).toContain(first);
    }

    const { code } = await json<{ code: string }>(ask(`${phones}/login-codes`, { method: "POST", token }));
    const login = await ask(`${phones}/login`, { method: "POST", body: { code } });
    expect(login.headers.get("content-encoding")).toBeNull();
    expect(await login.json()).toEqual({ token });
  }));

test("turned off, the port is closed, and one that is taken is told of", async () => {
  const port = freePort();
  await withServers(async (local, phones) => {
    await turnOn(local);
    await json(ask(`${local}/mobile`, { method: "PUT", token: TOKEN, body: { enabled: false } }));
    for (let left = 50; left > 0 && (await ask(phones).catch(() => null)) !== null; left--) await Bun.sleep(20);
    await expect(ask(phones)).rejects.toThrow();

    const other = Bun.serve({ port, hostname: "127.0.0.1", fetch: () => new Response() });
    await json(ask(`${local}/mobile`, { method: "PUT", token: TOKEN, body: { enabled: true } }));
    expect((await until(local, "failed")).error).toContain(String(port));
    await other.stop(true);
    expect((await until(local, "ready")).error).toBeNull();
  }, port);
});

const withAccess = <A, E>(use: (stateDir: string) => Effect.Effect<A, E, MobileAccess>, again?: typeof use) => {
  const stateDir = mkdtempSync(join(tmpdir(), "hiramake-mobile-state-"));
  const layer = () =>
    MobileAccess.layer({
      stateDir,
      port: 4110,
      scheme: "hiramake",
      addresses: () => ({ local: ["192.168.1.5"], tailscale: "100.64.0.9" }),
    }).pipe(Layer.provide(BunServices.layer), Layer.provideMerge(TestClock.layer()));
  return Effect.gen(function* () {
    yield* use(stateDir).pipe(Effect.provide(layer()));
    if (again !== undefined) yield* again(stateDir).pipe(Effect.provide(layer()));
  }).pipe(Effect.ensuring(Effect.sync(() => rmSync(stateDir, { recursive: true, force: true }))), Effect.runPromise);
};

const codeOf = ({ link }: Pairing): string => new URL(link).searchParams.get("code")!;

test("a link is good for ten minutes, and only the last one", () =>
  withAccess(() =>
    Effect.gen(function* () {
      const access = yield* MobileAccess;
      const before = yield* access.startPairing;
      const last = yield* access.startPairing;
      expect(new URL(last.link).searchParams.getAll("host")).toContain("192.168.1.5");
      expect(new URL(last.link).searchParams.getAll("host").at(-1)).toBe("100.64.0.9");
      expect((yield* Effect.flip(access.pair(codeOf(before), "Phone")))._tag).toBe("InvalidLoginCode");
      yield* TestClock.adjust("10 minutes");
      expect((yield* Effect.flip(access.pair(codeOf(last), "Phone")))._tag).toBe("InvalidLoginCode");
      const closed = yield* access.startPairing;
      yield* access.stopPairing;
      expect((yield* Effect.flip(access.pair(codeOf(closed), "Phone")))._tag).toBe("InvalidLoginCode");
    }),
  ));

const KEY = { keyId: "ABCDE12345", teamId: "TEAM123456" };

test("what was set and who was let in are kept, for the user's eyes alone", () =>
  withAccess(
    (stateDir) =>
      Effect.gen(function* () {
        const access = yield* MobileAccess;
        const key = "-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----";
        const state = yield* access.update({ computerName: " Home  Mac ", notifyAfter: 5, pushKey: { ...KEY, key } });
        expect(state).toMatchObject({ computerName: "Home Mac", notifyAfter: 5, pushKey: KEY });
        expect(JSON.stringify(state)).not.toContain("PRIVATE KEY");
        const wrong = { ...KEY, key: "no key" };
        expect((yield* Effect.flip(access.update({ pushKey: wrong })))._tag).toBe("InvalidMobileSettings");
        const { deviceId } = yield* access.pair(codeOf(yield* access.startPairing), "Phone");
        yield* access.renameDevice(deviceId, "Pocket");
        expect((yield* Effect.flip(access.renameDevice("nobody", "x")))._tag).toBe("DeviceNotFound");
        for (const file of readdirSync(stateDir)) expect(statSync(join(stateDir, file)).mode & 0o077).toBe(0);
      }),
    () =>
      Effect.gen(function* () {
        const access = yield* MobileAccess;
        const state = yield* access.state;
        expect(state).toMatchObject({ computerName: "Home Mac", notifyAfter: 5, pushKey: KEY });
        expect(state.devices.map(({ name }) => name)).toEqual(["Pocket"]);
        expect((yield* access.update({ computerName: "  " })).computerName).not.toBe("");
      }),
  ));

test("a phone goes by the same certificate after a restart", async () => {
  const stateDir = mkdtempSync(join(tmpdir(), "hiramake-mobile-identity-"));
  const load = () => loadIdentity(stateDir).pipe(Effect.provide(BunServices.layer), Effect.runPromise);
  const made = await load();
  expect(await load()).toEqual(made);
  rmSync(stateDir, { recursive: true, force: true });
});

test("a phone finds this machine by the adapters of its networks and by Tailscale", () => {
  const at = (address: string, family: "IPv4" | "IPv6" = "IPv4", internal = false) =>
    ({ address, family, internal }) as NetworkInterfaceInfo;
  const interfaces = {
    lo0: [at("127.0.0.1", "IPv4", true)],
    en10: [at("10.0.0.7")],
    en1: [at("fe80::1", "IPv6"), at("192.168.1.5")],
    en5: [at("169.254.3.4")],
    bridge100: [at("192.168.64.1")],
    utun3: [at("10.8.0.2")],
    utun4: [at("100.101.102.103")],
  };
  expect(addressesOf(interfaces)).toEqual({ local: ["192.168.1.5", "10.0.0.7"], tailscale: "100.101.102.103" });
  expect(addressesOf({ utun4: [at("100.128.0.1")] })).toEqual({ local: [], tailscale: null });
});

const address: PushAddress = {
  token: "ab".repeat(32),
  topic: "com.hiramake.ios",
  sandbox: true,
  kinds: ["approval", "completed"],
};

/** A key of the kind that Apple gives. */
const makeKey = async () => {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const der = Buffer.from(await crypto.subtle.exportKey("pkcs8", pair.privateKey)).toString("base64");
  return { publicKey: pair.publicKey, key: `-----BEGIN PRIVATE KEY-----\n${der}\n-----END PRIVATE KEY-----\n` };
};

test("Apple is shown a token that the user's key has signed", async () => {
  const { publicKey, key } = await makeKey();
  const [header, claims, signature] = (await providerToken({ ...KEY, key }, 1_800_000_000_000)).split(".");
  const read = (part: string) => JSON.parse(Buffer.from(part, "base64url").toString()) as unknown;
  expect(read(header!)).toEqual({ alg: "ES256", kid: KEY.keyId });
  expect(read(claims!)).toEqual({ iss: KEY.teamId, iat: 1_800_000_000 });
  const algorithm = { name: "ECDSA", hash: "SHA-256" };
  const signed = new TextEncoder().encode(`${header}.${claims}`);
  expect(await crypto.subtle.verify(algorithm, publicKey, Buffer.from(signature!, "base64url"), signed)).toBe(true);
});

test("a push goes over HTTP/2, and an address that Apple no longer knows is told from a failure", async () => {
  const { createServer } = await import("node:http2");
  let status = 200;
  let answer = "";
  const got: Array<{ headers: Record<string, unknown>; body: string }> = [];
  const server = createServer();
  server.on("stream", (stream, headers) => {
    let body = "";
    stream.on("data", (chunk) => void (body += String(chunk)));
    stream.on("end", () => {
      got.push({ headers: { ...headers }, body });
      stream.respond({ ":status": status });
      stream.end(answer);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as { port: number };
  const { key } = await makeKey();
  const message: PushMessage = { title: "Fix it", subtitle: "完了 · app", body: "Done", subject: "thread:t" };
  const send = () => sendPush({ ...KEY, key }, address, message, `http://127.0.0.1:${port}`);
  expect(await send()).toBe("sent");
  expect(got[0]!.headers).toMatchObject({
    ":path": `/3/device/${address.token}`,
    "apns-topic": address.topic,
    "apns-push-type": "alert",
  });
  expect(JSON.parse(got[0]!.body)).toMatchObject({
    aps: { alert: { title: "Fix it", subtitle: "完了 · app", body: "Done" } },
    subject: "thread:t",
  });
  status = 410;
  expect(await send()).toBe("gone");
  status = 400;
  answer = '{"reason":"BadDeviceToken"}';
  expect(await send()).toBe("gone");
  answer = '{"reason":"TopicDisallowed"}';
  expect(await send()).toBe("failed");
  server.close();
  expect(await send()).toBe("failed");
});

test("the phone hears only once the user is away, and only of what is still open", async () => {
  let idle = Duration.zero;
  let result: "sent" | "gone" = "sent";
  const sent: Array<string> = [];
  const outlet = Layer.succeed(PushOutlet, {
    idle: Effect.sync(() => idle),
    send: (_key, _address, message) =>
      Effect.sync(() => {
        sent.push(`${message.subject} ${message.body}`);
        return result;
      }),
  });
  const { key } = await makeKey();
  await Effect.gen(function* () {
    const access = yield* MobileAccess;
    const store = yield* EventStore;
    yield* access.update({ enabled: true, notifyAfter: 2, pushKey: { ...KEY, key } });
    const { token } = yield* access.pair(codeOf(yield* access.startPairing), "Phone");
    yield* access.setPushAddress(token, address);

    yield* store.append({ _tag: "RepositoryAdded", repositoryId: "p", cwd: "/code/app", branch: "main" });
    const start = (threadId: string) =>
      store.append({ _tag: "ThreadStarted", threadId, repositoryId: "p", provider: "claude", cwd: "/code/app" });
    const end = (threadId: string, status: "completed" | "error") =>
      Effect.gen(function* () {
        yield* store.append({ _tag: "TurnStarted", threadId, turnId: `${threadId}-1`, text: "Fix it" });
        yield* store.append({ _tag: "MessageCompleted", threadId, turnId: `${threadId}-1`, text: "Done" });
        yield* store.append({ _tag: "TurnCompleted", threadId, turnId: `${threadId}-1`, status });
      });
    for (const id of ["open", "read", "failed"]) yield* start(id);
    yield* end("open", "completed");
    yield* end("read", "completed");
    // Which the user does not want to hear of there.
    yield* end("failed", "error");
    yield* store.append({ _tag: "ThreadRead", threadId: "read" });
    const settle = Effect.gen(function* () {
      yield* Effect.promise(() => Bun.sleep(50));
      yield* TestClock.adjust("5 seconds");
      yield* Effect.promise(() => Bun.sleep(50));
    });
    yield* settle;
    expect(sent).toEqual([]);
    idle = Duration.minutes(2);
    yield* settle;
    expect(sent).toEqual(["thread:open Done"]);
    yield* settle;
    expect(sent).toHaveLength(1);

    result = "gone";
    yield* end("read", "completed");
    yield* settle;
    expect(sent).toHaveLength(2);
    expect(yield* access.push).toBeNull();
  }).pipe(
    Effect.provide(
      MobilePush.layerWithoutOutlet.pipe(
        Layer.provide(outlet),
        Layer.provideMerge(testServices()),
        Layer.provideMerge(TestClock.layer()),
      ),
    ),
    Effect.runPromise,
  );
});

test("a phone looks through the folders of this machine", () =>
  withServers(async (local) => {
    const root = mkdtempSync(join(tmpdir(), "hiramake-folders-"));
    for (const folder of ["b10", "b2/.git", ".hidden"]) mkdirSync(join(root, folder), { recursive: true });
    writeFileSync(join(root, "file"), "");
    const list = (path: string) => ask(`${local}/host/folders?path=${encodeURIComponent(path)}`, { token: TOKEN });
    expect(await json<unknown>(list(root))).toEqual({
      path: root,
      parent: join(root, ".."),
      folders: [
        { name: "b2", path: join(root, "b2"), isRepository: true },
        { name: "b10", path: join(root, "b10"), isRepository: false },
      ],
    });
    expect(await json<{ parent: null }>(list("/"))).toMatchObject({ path: "/", parent: null });
    expect((await list("code")).status).toBe(500);
    expect((await list(join(root, "none"))).status).toBe(500);
    rmSync(root, { recursive: true, force: true });
  }));
