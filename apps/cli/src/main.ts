import { BunRuntime, BunServices } from "@effect/platform-bun";
import { Effect } from "effect";
import { CliConfig, Command, GlobalFlag } from "effect/cli";
import { hrmk } from "./hrmk";

Command.run(hrmk, { version: "0.0.0" }).pipe(
  Effect.provide(CliConfig.layer({ builtIns: [GlobalFlag.Help] })),
  Effect.provide(BunServices.layer),
  BunRuntime.runMain,
);
