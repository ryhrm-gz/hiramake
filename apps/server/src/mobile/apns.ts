import { connect, constants } from "node:http2";
import type { PushAddress, PushKey } from "@hiramake/protocol";

/** Apple takes one for up to an hour, and refuses who makes a new one more than every 20 minutes. */
const TOKEN_LIFETIME = 40 * 60 * 1000;
const TIMEOUT = 15_000;

export interface PushMessage {
  readonly title: string;
  readonly subtitle: string;
  readonly body: string;
  /** What it is about. A later one about the same takes its place. */
  readonly subject: string;
}

/** `gone`: the app is no longer on that phone, or has another address there. */
export type PushResult = "sent" | "gone" | "failed";

const encode = (value: unknown): string => Buffer.from(JSON.stringify(value)).toString("base64url");

/** What shows Apple that the server may send for the user's team. */
export const providerToken = async ({ keyId, teamId, key }: PushKey & { readonly key: string }, now: number) => {
  const der = Buffer.from(key.replace(/-----[^-]+-----|\s/g, ""), "base64");
  const algorithm = { name: "ECDSA", namedCurve: "P-256", hash: "SHA-256" };
  const imported = await crypto.subtle.importKey("pkcs8", der, algorithm, false, ["sign"]);
  const signed = `${encode({ alg: "ES256", kid: keyId })}.${encode({ iss: teamId, iat: Math.floor(now / 1000) })}`;
  const signature = await crypto.subtle.sign(algorithm, imported, new TextEncoder().encode(signed));
  return `${signed}.${Buffer.from(signature).toString("base64url")}`;
};

let last: { readonly key: string; readonly token: string; readonly at: number } | null = null;
const currentToken = async (key: PushKey & { readonly key: string }): Promise<string> => {
  const now = Date.now();
  const of = `${key.teamId}/${key.keyId}/${key.key}`;
  if (last === null || last.key !== of || now - last.at > TOKEN_LIFETIME) {
    last = { key: of, token: await providerToken(key, now), at: now };
  }
  return last.token;
};

/** As many bytes of `text` as fit: Apple takes no message of more than 4 KB. */
const MAX_TEXT_CHARS = 300;

export const pushPayload = ({ title, subtitle, body, subject }: PushMessage): string =>
  JSON.stringify({
    aps: {
      alert: { title: title.slice(0, MAX_TEXT_CHARS), subtitle: subtitle.slice(0, MAX_TEXT_CHARS), body },
      sound: "default",
      "thread-id": subject,
    },
    subject,
  });

const hostOf = ({ sandbox }: PushAddress): string =>
  sandbox ? "https://api.sandbox.push.apple.com" : "https://api.push.apple.com";

/** Hands `message` to Apple, which speaks nothing but HTTP/2. */
export const sendPush = async (
  key: PushKey & { readonly key: string },
  address: PushAddress,
  message: PushMessage,
  host = hostOf(address),
): Promise<PushResult> => {
  const authorization = `bearer ${await currentToken(key)}`;
  // At most 64 bytes, which a folder's path would be over.
  const collapseId = new Bun.CryptoHasher("sha256").update(message.subject).digest("hex").slice(0, 32);
  return new Promise((done) => {
    const session = connect(host);
    const finish = (result: PushResult) => {
      clearTimeout(timer);
      session.destroy();
      done(result);
    };
    const timer = setTimeout(() => finish("failed"), TIMEOUT);
    session.on("error", () => finish("failed"));
    const request = session.request({
      [constants.HTTP2_HEADER_METHOD]: "POST",
      [constants.HTTP2_HEADER_PATH]: `/3/device/${address.token}`,
      authorization,
      "apns-topic": address.topic,
      "apns-push-type": "alert",
      "apns-priority": "10",
      "apns-collapse-id": collapseId,
    });
    let status = 0;
    let answer = "";
    request.setEncoding("utf8");
    request.on("response", (headers) => void (status = Number(headers[constants.HTTP2_HEADER_STATUS])));
    request.on("data", (chunk: string) => void (answer += chunk));
    request.on("error", () => finish("failed"));
    request.on("end", () => {
      if (status === 200) finish("sent");
      else finish(status === 410 || answer.includes("BadDeviceToken") ? "gone" : "failed");
    });
    request.end(pushPayload(message));
  });
};
