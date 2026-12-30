import { join } from "node:path";
import { Effect, FileSystem, Schema } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { collectOutput } from "../host/collectOutput";

/** What the server shows a phone that connects. */
export interface MobileIdentity {
  readonly key: string;
  readonly cert: string;
  /** SHA-256 of the certificate, in Base64url. The phone has it from the link, and takes no other. */
  readonly fingerprint: string;
}

export class IdentityFailed extends Schema.TaggedError<IdentityFailed>()("IdentityFailed", {
  message: Schema.String,
}) {}

const FILE = "mobile-identity.pem";

const block = (pem: string, kind: string) =>
  new RegExp(`-----BEGIN ${kind}-----[^]+?-----END ${kind}-----`).exec(pem)?.[0];

const parse = (pem: string): MobileIdentity | null => {
  const key = block(pem, "(?:EC )?PRIVATE KEY");
  const cert = block(pem, "CERTIFICATE");
  if (key === undefined || cert === undefined) return null;
  const der = Buffer.from(cert.replace(/-----[^-]+-----|\s/g, ""), "base64");
  return { key, cert, fingerprint: new Bun.CryptoHasher("sha256").update(der).digest("base64url") };
};

/** The one in `stateDir`, which stays the same, as every phone goes by it. The first time it is made. */
export const loadIdentity = Effect.fnUntraced(
  function* (stateDir: string) {
    const fs = yield* FileSystem.FileSystem;
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const file = join(stateDir, FILE);
    const kept = yield* fs.readFileString(file).pipe(
      Effect.map(parse),
      Effect.orElseSucceed(() => null),
    );
    if (kept !== null) return kept;
    const { stdout, stderr } = yield* collectOutput(
      spawner,
      // The system's own, whatever else is in the PATH. No name is checked, so it needs none.
      ChildProcess.make("/usr/bin/openssl", [
        ...["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1"],
        // The curve by its name, or Bun's TLS does not take the key.
        ...["-pkeyopt", "ec_param_enc:named_curve", "-nodes"],
        ...["-days", "7300", "-subj", "/CN=hiramake", "-keyout", "/dev/stdout"],
      ]),
    );
    const made = parse(stdout);
    if (made === null) return yield* new IdentityFailed({ message: stderr.trim() });
    yield* fs.writeFileString(file, `${made.key}\n${made.cert}\n`, { mode: 0o600 });
    return made;
  },
  Effect.catchTag("PlatformError", (error) => Effect.fail(new IdentityFailed({ message: error.message }))),
);
