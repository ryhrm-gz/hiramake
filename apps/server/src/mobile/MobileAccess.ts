import { hostname, networkInterfaces } from "node:os";
import { join } from "node:path";
import {
  Clock,
  Context,
  DateTime,
  Duration,
  Effect,
  FileSystem,
  Layer,
  Schema,
  Semaphore,
  Stream,
  SubscriptionRef,
} from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import {
  DeviceNotFound,
  InvalidLoginCode,
  InvalidMobileSettings,
  MobileDevice,
  type MobileHost,
  type MobilePatch,
  type MobileState,
  type MobileStatus,
  NotifyAfter,
  type Paired,
  type Pairing,
  PushAddress,
  PushKey,
} from "@hiramake/protocol";
import { collectOutput } from "../host/collectOutput";
import { serverMessages } from "../host/ServerLanguage";
import { type Addresses, addressesOf } from "./addresses";
import { type IdentityFailed, loadIdentity, type MobileIdentity } from "./MobileIdentity";

const FILE = "mobile.json";
/** A phone asks for something all the time. */
const SEEN_SAVED_EVERY = Duration.minutes(1);
const PAIRING_LIFETIME = Duration.minutes(10);
const MAX_NAME_CHARS = 64;

const Device = Schema.Struct({ ...MobileDevice.fields, token: Schema.String, push: Schema.NullOr(PushAddress) });
export type Device = typeof Device.Type;

const Kept = Schema.Struct({
  enabled: Schema.Boolean,
  /** Null for the system's. */
  computerName: Schema.NullOr(Schema.String),
  notifyAfter: Schema.NullOr(NotifyAfter),
  pushKey: Schema.NullOr(Schema.Struct({ ...PushKey.fields, key: Schema.String })),
  devices: Schema.Array(Device),
});
type Kept = typeof Kept.Type;
const KeptJson = Schema.fromJsonString(Kept);

const initial: Kept = { enabled: false, computerName: null, notifyAfter: 2, pushKey: null, devices: [] };

export interface MobileAccessOptions {
  /** The server's folder. */
  readonly stateDir: string;
  /** The one that phones connect to. */
  readonly port: number;
  /** That of the links to the app. */
  readonly scheme: string;
  readonly addresses?: () => Addresses;
}

/** What the port for phones goes by. Another `generation` closes all that is open there. */
export interface MobileListening {
  readonly enabled: boolean;
  readonly generation: number;
}

const random = (bytes: number, encoding: "hex" | "base64url"): string =>
  Buffer.from(crypto.getRandomValues(new Uint8Array(bytes))).toString(encoding);

const cleanName = (name: string): string => name.trim().replace(/\s+/g, " ").slice(0, MAX_NAME_CHARS).toWellFormed();

/**
 * Which phones may use the server, and how they are let in. Whoever has the token of one can do all that the user can,
 * so the file with them is for the user alone. The port that they connect to is `MobileListener`'s.
 */
export class MobileAccess extends Context.Service<
  MobileAccess,
  {
    /** What its port shows a phone. */
    readonly identity: Effect.Effect<MobileIdentity, IdentityFailed>;
    readonly port: number;
    readonly state: Effect.Effect<MobileState>;
    update(patch: MobilePatch): Effect.Effect<MobileState, InvalidMobileSettings>;
    readonly startPairing: Effect.Effect<Pairing, InvalidMobileSettings>;
    readonly stopPairing: Effect.Effect<void>;
    pair(code: string, name: string): Effect.Effect<Paired, InvalidLoginCode>;
    renameDevice(deviceId: string, name: string): Effect.Effect<MobileState, DeviceNotFound>;
    removeDevice(deviceId: string): Effect.Effect<MobileState>;
    /** The tokens that are good now. */
    readonly tokens: Effect.Effect<ReadonlyArray<string>>;
    /** The phone with this token asked for something. */
    seen(token: string): Effect.Effect<void>;
    readonly host: Effect.Effect<MobileHost>;
    setPushAddress(token: string, address: PushAddress): Effect.Effect<void, DeviceNotFound>;
    /** The phone gives up its token. */
    leave(token: string): Effect.Effect<void, DeviceNotFound>;
    /** For `MobilePush`: the phones to tell, and how. Null while there is nothing to tell or no way to. */
    readonly push: Effect.Effect<{
      readonly after: Duration.Duration;
      readonly key: PushKey & { readonly key: string };
      readonly devices: ReadonlyArray<Device & { readonly push: PushAddress }>;
    } | null>;
    /** Apple's push service no longer knows it. */
    forgetPushAddress(deviceId: string): Effect.Effect<void>;
    readonly listening: Stream.Stream<MobileListening>;
    setStatus(status: MobileStatus, error?: string): Effect.Effect<void>;
  }
>()("hiramake/server/MobileAccess") {
  static readonly layer = ({
    stateDir,
    port,
    scheme,
    addresses = () => addressesOf(networkInterfaces()),
  }: MobileAccessOptions) =>
    Layer.effect(
      MobileAccess,
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
        const services = yield* Effect.context<FileSystem.FileSystem | ChildProcessSpawner.ChildProcessSpawner>();
        const lock = yield* Semaphore.make(1);
        const file = join(stateDir, FILE);

        let kept = yield* fs.readFileString(file).pipe(
          Effect.flatMap(Schema.decodeEffect(KeptJson)),
          Effect.orElseSucceed(() => initial),
        );
        let status: { readonly status: MobileStatus; readonly error: string | null } = {
          status: kept.enabled ? "starting" : "off",
          error: null,
        };
        let pairing: { readonly code: string; readonly expires: number } | null = null;
        const seenAt = new Map<string, number>();
        const listening = yield* SubscriptionRef.make<MobileListening>({ enabled: kept.enabled, generation: 0 });

        /** Never leaves half a file. */
        const save = (next: Kept) => {
          const half = `${file}.${crypto.randomUUID()}.tmp`;
          return fs.writeFileString(half, Schema.encodeSync(KeptJson)(next), { mode: 0o600 }).pipe(
            Effect.andThen(fs.rename(half, file)),
            Effect.onError(() => Effect.ignore(fs.remove(half))),
            Effect.andThen(Effect.sync(() => void (kept = next))),
            Effect.orDie,
          );
        };
        const change = (next: (kept: Kept) => Kept) => lock.withPermit(Effect.suspend(() => save(next(kept))));
        const changeDevice = (matches: (device: Device) => boolean, next: (device: Device) => Device) =>
          change((kept) => ({ ...kept, devices: kept.devices.map((item) => (matches(item) ? next(item) : item)) }));

        /** The name that the system has for this machine, under `key`. */
        const systemName = (key: "ComputerName" | "LocalHostName") =>
          collectOutput(spawner, ChildProcess.make("/usr/sbin/scutil", ["--get", key])).pipe(
            Effect.map(({ stdout }) => stdout.trim()),
            Effect.orElseSucceed(() => ""),
            Effect.map((name) => name || hostname().replace(/\.local$/, "")),
          );
        const computerName = Effect.suspend(() =>
          kept.computerName === null ? systemName("ComputerName") : Effect.succeed(kept.computerName),
        );

        const state = Effect.gen(function* () {
          const { local, tailscale } = addresses();
          return {
            enabled: kept.enabled,
            ...status,
            computerName: yield* computerName,
            local: local[0] ?? null,
            tailscale,
            notifyAfter: kept.notifyAfter,
            pushKey: kept.pushKey === null ? null : { keyId: kept.pushKey.keyId, teamId: kept.pushKey.teamId },
            devices: kept.devices.map(({ deviceId, name, pairedAt, lastSeenAt }) => ({
              deviceId,
              name,
              pairedAt,
              lastSeenAt,
            })),
          } satisfies MobileState;
        });

        /** The name in the local network stays when the address there changes. */
        const hosts = systemName("LocalHostName").pipe(
          Effect.map((name) => {
            const { local, tailscale } = addresses();
            return [...local, `${name}.local`, ...(tailscale === null ? [] : [tailscale])];
          }),
        );

        const identity = yield* Effect.cachedInvalidateWithTTL(loadIdentity(stateDir), Duration.infinity).pipe(
          Effect.map(([load, forget]) =>
            load.pipe(
              Effect.tapError(() => forget),
              Effect.provideContext(services),
            ),
          ),
        );

        const removeWhere = Effect.fnUntraced(function* (matches: (device: Device) => boolean) {
          if (!kept.devices.some(matches)) return false;
          yield* change((kept) => ({ ...kept, devices: kept.devices.filter((device) => !matches(device)) }));
          // It may follow the events or a terminal, and would go on to.
          yield* SubscriptionRef.update(listening, (now) => ({ ...now, generation: now.generation + 1 }));
          return true;
        });

        const requireDevice = (matches: (device: Device) => boolean) =>
          Effect.suspend(() => (kept.devices.some(matches) ? Effect.void : Effect.fail(new DeviceNotFound())));

        return MobileAccess.of({
          identity,
          port,
          state,
          update: Effect.fnUntraced(function* (patch) {
            const { enabled, computerName, notifyAfter, pushKey } = patch;
            if (pushKey != null) {
              const { keyId, teamId, key } = pushKey;
              const isKey = key.includes("-----BEGIN PRIVATE KEY-----");
              if (!isKey || !/^[A-Z0-9]{10}$/.test(keyId) || !/^[A-Z0-9]{10}$/.test(teamId)) {
                return yield* new InvalidMobileSettings({ message: serverMessages()("mobile.invalidPushKey") });
              }
            }
            yield* change((kept) => ({
              ...kept,
              enabled: enabled ?? kept.enabled,
              computerName: computerName === undefined ? kept.computerName : cleanName(computerName) || null,
              notifyAfter: notifyAfter === undefined ? kept.notifyAfter : notifyAfter,
              pushKey: pushKey === undefined ? kept.pushKey : pushKey,
            }));
            const now = yield* SubscriptionRef.get(listening);
            if (enabled !== undefined && (enabled !== now.enabled || status.status === "failed")) {
              pairing = null;
              status = { status: enabled ? "starting" : "off", error: null };
              yield* SubscriptionRef.set(listening, { enabled, generation: now.generation + 1 });
            }
            return yield* state;
          }),
          startPairing: Effect.gen(function* () {
            const { fingerprint } = yield* identity.pipe(
              Effect.mapError(({ message }) => new InvalidMobileSettings({ message })),
            );
            const code = random(16, "base64url");
            const expires = (yield* Clock.currentTimeMillis) + Duration.toMillis(PAIRING_LIFETIME);
            pairing = { code, expires };
            const query = new URLSearchParams([
              ["name", yield* computerName],
              ...(yield* hosts).map((host) => ["host", host] as [string, string]),
              ["port", String(port)],
              ["key", fingerprint],
              ["code", code],
            ]);
            // Not a "+", which only a form reads as a space.
            const link = `${scheme}://pair?${query.toString().replaceAll("+", "%20")}`;
            return { link, expiresAt: DateTime.formatIso(DateTime.makeUnsafe(expires)) };
          }),
          stopPairing: Effect.sync(() => void (pairing = null)),
          pair: Effect.fnUntraced(function* (code, name) {
            const now = yield* Clock.currentTimeMillis;
            // A guess leaves it as it is, or anyone in the network could keep the user's phone out.
            if (pairing === null || pairing.expires <= now || pairing.code !== code) {
              return yield* new InvalidLoginCode();
            }
            pairing = null;
            const at = DateTime.formatIso(DateTime.makeUnsafe(now));
            const device: Device = {
              deviceId: crypto.randomUUID(),
              name: cleanName(name) || "iPhone",
              pairedAt: at,
              lastSeenAt: at,
              token: random(32, "hex"),
              push: null,
            };
            yield* change((kept) => ({ ...kept, devices: [device, ...kept.devices] }));
            return { deviceId: device.deviceId, token: device.token, computerName: yield* computerName };
          }),
          renameDevice: Effect.fnUntraced(function* (deviceId, name) {
            const matches = (device: Device) => device.deviceId === deviceId;
            yield* requireDevice(matches);
            yield* changeDevice(matches, (device) => ({ ...device, name: cleanName(name) || device.name }));
            return yield* state;
          }),
          removeDevice: (deviceId) => removeWhere((device) => device.deviceId === deviceId).pipe(Effect.andThen(state)),
          tokens: Effect.sync(() => kept.devices.map(({ token }) => token)),
          seen: Effect.fnUntraced(function* (token) {
            const now = yield* Clock.currentTimeMillis;
            if (now - (seenAt.get(token) ?? -Infinity) < Duration.toMillis(SEEN_SAVED_EVERY)) return;
            seenAt.set(token, now);
            const lastSeenAt = DateTime.formatIso(DateTime.makeUnsafe(now));
            yield* changeDevice(
              (device) => device.token === token,
              (device) => ({ ...device, lastSeenAt }),
            );
          }),
          host: Effect.all({ computerName, hosts }),
          setPushAddress: Effect.fnUntraced(function* (token, push) {
            const matches = (device: Device) => device.token === token;
            yield* requireDevice(matches);
            yield* changeDevice(matches, (device) => ({ ...device, push }));
          }),
          leave: Effect.fnUntraced(function* (token) {
            if (!(yield* removeWhere((device) => device.token === token))) return yield* new DeviceNotFound();
          }),
          push: Effect.sync(() => {
            const { enabled, notifyAfter, pushKey, devices } = kept;
            const reachable = devices.flatMap((device) =>
              device.push === null ? [] : [{ ...device, push: device.push }],
            );
            if (!enabled || notifyAfter === null || pushKey === null || reachable.length === 0) return null;
            return { after: Duration.minutes(notifyAfter), key: pushKey, devices: reachable };
          }),
          forgetPushAddress: (deviceId) =>
            changeDevice(
              (device) => device.deviceId === deviceId,
              (device) => ({ ...device, push: null }),
            ),
          listening: SubscriptionRef.changes(listening),
          setStatus: (next, error) => Effect.sync(() => void (status = { status: next, error: error ?? null })),
        });
      }),
    );
}
