import { expect, test } from "bun:test";
import {
  AgentCli,
  AgentCliUpdate,
  applySettingsUpdate,
  InvalidRepositoryPath,
  HostFolder,
  McpApps,
  McpConnections,
  MobileHost,
  MobilePatch,
  MobileState,
  NotificationMessage,
  Paired,
  Pairing,
  PushAddress,
  PushKind,
  RepositoryFolderExists,
  RepositoryNeedsGit,
  RepositorySetupFailed,
  RepositoryState,
  PromptLayouts,
  ProviderEffortLevels,
  ProviderKinds,
  ProviderModelsResponse,
  ProviderUsage,
  PullRequestNotice,
  ResourceOwner,
  Resources,
  ResourceTarget,
  Settings,
  SettingsUpdated,
  ThreadNotice,
  UsageWindowKinds,
} from "@hiramake/protocol";
import { Schema } from "effect";
import agentClis from "../Tests/HiramakeCoreTests/Fixtures/agentClis.json";
import mcpConnections from "../Tests/HiramakeCoreTests/Fixtures/mcpConnections.json";
import mobile from "../Tests/HiramakeCoreTests/Fixtures/mobile.json";
import notifications from "../Tests/HiramakeCoreTests/Fixtures/notifications.json";
import repositoryErrors from "../Tests/HiramakeCoreTests/Fixtures/repositoryErrors.json";
import fixture from "../Tests/HiramakeCoreTests/Fixtures/settings.json";
import resources from "../Tests/HiramakeCoreTests/Fixtures/resources.json";
import usage from "../Tests/HiramakeCoreTests/Fixtures/usage.json";

// The app has the settings in Swift too (`ServerSettings.swift`). This and `ProtocolTests.swift` hold both to the same
// file: a setting that is added here only fails this test until it is in the file, and then the other one.

const strictly = <S extends Schema.ConstraintDecoder<unknown>>(schema: S, value: unknown): S["Type"] =>
  Schema.decodeUnknownSync(schema)(value, { onExcessProperty: "error" });

test("the settings in the fixture are the protocol's", () => {
  const before = strictly(Settings, fixture.before);
  const changes = fixture.changes.map((change) => strictly(SettingsUpdated, { _tag: "SettingsUpdated", ...change }));
  expect(changes.reduce(applySettingsUpdate, before)).toEqual(strictly(Settings, fixture.after));
});

test("the repositories and the models in the fixture are the protocol's", () => {
  strictly(Schema.Array(RepositoryState), fixture.repositories);
  strictly(ProviderModelsResponse, fixture.catalog);
});

test("the fixture has every choice of the protocol", () => {
  const providers = ProviderKinds.map((provider) => [
    provider,
    { effortLevels: ProviderEffortLevels[provider] },
  ]);
  expect<unknown>(fixture.providers).toEqual(Object.fromEntries(providers));
});

test("the prompts in the fixture are the protocol's", () => {
  expect<unknown>(fixture.prompts).toEqual(PromptLayouts);
});

test("the notifications in the fixture are the protocol's, with one of each kind", () => {
  const messages = strictly(Schema.Array(NotificationMessage), notifications);
  expect(messages.flatMap((message) => ("kind" in message ? [message.kind] : []))).toEqual([
    ...ThreadNotice.fields.kind.literals,
    ...PullRequestNotice.fields.kind.literals,
  ]);
});

test("the usage in the fixture is the protocol's, with a window of each kind", () => {
  const [first] = strictly(Schema.Array(ProviderUsage), usage);
  expect(first?.windows.map(({ kind }) => kind)).toEqual([...UsageWindowKinds]);
});

test("the resources in the fixture are the protocol's, with an owner, a state and a target of each kind", () => {
  const { threads, processes } = strictly(Resources, resources.read);
  expect(new Set(processes.map(({ owner }) => owner._tag)).size).toBe(ResourceOwner.members.length);
  expect(new Set(threads.map(({ status }) => status)).size).toBe(3);
  const targets = strictly(Schema.Array(ResourceTarget), resources.targets);
  expect(targets.map(({ _tag }) => _tag)).toEqual(["Thread", "Terminal", "Processes"]);
});

test("the agents' commands in the fixture are the protocol's", () => {
  strictly(Schema.Array(AgentCli), agentClis.clis);
  strictly(Schema.Array(AgentCliUpdate), agentClis.updates);
});

test("the connections of other apps in the fixture are the protocol's, with every app", () => {
  const { apps } = strictly(McpConnections, mcpConnections);
  expect(apps.map(({ app }) => app)).toEqual([...McpApps]);
});

test("the errors of adding a repository in the fixture are the protocol's, with each of them", () => {
  const kinds = [InvalidRepositoryPath, RepositoryNeedsGit, RepositoryFolderExists, RepositorySetupFailed];
  const errors = strictly(Schema.Array(Schema.Union(kinds)), repositoryErrors);
  expect(new Set(errors.map(({ _tag }) => _tag)).size).toBe(kinds.length);
});

test("what the fixture has of the phones is the protocol's", () => {
  strictly(Schema.Array(MobileState), mobile.states);
  const changes = strictly(Schema.Array(MobilePatch), mobile.changes);
  expect([...new Set(changes.flatMap(Object.keys))].sort()).toEqual(Object.keys(MobilePatch.fields).sort());
  strictly(Pairing, mobile.pairing);
  strictly(Paired, mobile.paired);
  strictly(MobileHost, mobile.host);
  strictly(HostFolder, mobile.folder);
  expect(strictly(PushAddress, mobile.push).kinds).toEqual([...PushKind.literals]);
  expect([...PushKind.literals]).toEqual([
    ...ThreadNotice.fields.kind.literals,
    ...PullRequestNotice.fields.kind.literals,
  ]);
});
