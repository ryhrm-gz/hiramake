/**
 * The user's phone (`apps/ios`), which reaches this server over TLS on a port of its own. It is let in once, with the
 * link that the app's settings show as a QR code, and has a token of its own from then on.
 */
import { Schema } from "effect";

/** A phone that was let in. */
export const MobileDevice = Schema.Struct({
  deviceId: Schema.String,
  name: Schema.String,
  pairedAt: Schema.String,
  lastSeenAt: Schema.String,
});
export type MobileDevice = typeof MobileDevice.Type;

/** `failed`: the port could not be opened. */
export const MobileStatus = Schema.Literals(["off", "starting", "ready", "failed"]);
export type MobileStatus = typeof MobileStatus.Type;

/** After how many minutes away from this machine the phone is told what the user would miss. */
export const NotifyAfterMinutes = [0, 1, 2, 5, 10] as const;
export const NotifyAfter = Schema.Literals(NotifyAfterMinutes);
export type NotifyAfter = typeof NotifyAfter.Type;

/** The user's key for Apple's push service, without the key itself. */
export const PushKey = Schema.Struct({ keyId: Schema.String, teamId: Schema.String });
export type PushKey = typeof PushKey.Type;

/** The app's settings read it in Swift (`Mobile.swift`). */
export const MobileState = Schema.Struct({
  enabled: Schema.Boolean,
  status: MobileStatus,
  /** Why it `failed`. */
  error: Schema.NullOr(Schema.String),
  /** What the phone calls this machine. */
  computerName: Schema.String,
  /** This machine's address in the local network, and in the user's tailnet; null where it is in none. */
  local: Schema.NullOr(Schema.String),
  tailscale: Schema.NullOr(Schema.String),
  /** Null for never. */
  notifyAfter: Schema.NullOr(NotifyAfter),
  pushKey: Schema.NullOr(PushKey),
  /** The last one let in comes first. */
  devices: Schema.Array(MobileDevice),
});
export type MobileState = typeof MobileState.Type;

/** What the user changes. Only the fields present change. */
export const MobilePatch = Schema.Struct({
  enabled: Schema.optional(Schema.Boolean),
  /** A blank one is the system's. */
  computerName: Schema.optional(Schema.String),
  notifyAfter: Schema.optional(Schema.NullOr(NotifyAfter)),
  /** `key` is what is in the `.p8` file. */
  pushKey: Schema.optional(Schema.NullOr(Schema.Struct({ ...PushKey.fields, key: Schema.String }))),
});
export type MobilePatch = typeof MobilePatch.Type;

/** A link that lets one phone in, once and until `expiresAt`. */
export const Pairing = Schema.Struct({ link: Schema.String, expiresAt: Schema.String });
export type Pairing = typeof Pairing.Type;

/** What a phone gets for the code in the link. */
export const Paired = Schema.Struct({ deviceId: Schema.String, token: Schema.String, computerName: Schema.String });
export type Paired = typeof Paired.Type;

/** Where a phone finds this machine from now on, as its addresses change. */
export const MobileHost = Schema.Struct({ computerName: Schema.String, hosts: Schema.Array(Schema.String) });
export type MobileHost = typeof MobileHost.Type;

/** As those of the notices (`index.ts`). */
export const PushKind = Schema.Literals([
  "approval",
  "question",
  "completed",
  "failed",
  "checksPassed",
  "checksFailed",
]);
export type PushKind = typeof PushKind.Type;

/** Where Apple's push service finds the app on a phone. `sandbox`: it was installed from Xcode. */
export const PushAddress = Schema.Struct({
  token: Schema.String.check(Schema.isPattern(/^[0-9a-f]{16,200}$/)),
  /** The app's bundle id. */
  topic: Schema.NonEmptyString,
  sandbox: Schema.Boolean,
  /** What the user wants to hear of there. */
  kinds: Schema.Array(PushKind),
});
export type PushAddress = typeof PushAddress.Type;

/** A folder of this machine and those in it, for a phone to pick one. */
export const HostFolder = Schema.Struct({
  path: Schema.String,
  /** Null at the top. */
  parent: Schema.NullOr(Schema.String),
  folders: Schema.Array(Schema.Struct({ name: Schema.String, path: Schema.String, isRepository: Schema.Boolean })),
});
export type HostFolder = typeof HostFolder.Type;
