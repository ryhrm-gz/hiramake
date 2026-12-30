import { Effect, FileSystem, Layer } from "effect";
import { HostService } from "../src/host/HostService";
import { LoginCodes } from "../src/http/LoginCodes";
import { MobileAccess } from "../src/mobile/MobileAccess";

/** With no phone, and a folder of its own for them. */
const mobileLayer = (port: number) =>
  Layer.unwrap(
    Effect.gen(function* () {
      const stateDir = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped({ prefix: "hiramake-mobile-" });
      return MobileAccess.layer({ stateDir, port, scheme: "hiramake" });
    }).pipe(Effect.orDie),
  );

/** What the API needs besides the services a test is about. `mobilePort` is the one for phones, if it is opened. */
export const hostLayer = (mobilePort = 0) =>
  Layer.mergeAll(HostService.layer, LoginCodes.layer, mobileLayer(mobilePort));
