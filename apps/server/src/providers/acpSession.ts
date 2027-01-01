import { pathToFileURL } from "node:url";
import { Effect, type FileSystem, type Path, Predicate } from "effect";
import {
  type ApprovalOption,
  type ApprovalOptionKind,
  type Decision,
  type EffortLevel,
  isEffortLevel,
  parseFileMentions,
  type ProviderModel,
  type ProviderSkill,
} from "@hiramake/protocol";
import { MCP_SERVER_NAME } from "@hiramake/protocol/artifact";
import type { McpAccess } from "../cli/CliAccess";
import { serverMessages } from "../host/ServerLanguage";
import { type AcpConnection, AcpError, type AcpTransportFactory, connectAcp } from "./AcpClient";
import { textForAgent, type TurnInput } from "./ProviderAdapter";

/*
 * What the agents that hiramake runs over ACP have in common: how the messages of the protocol are read, and the ones to
 * them are made.
 */

export type AcpObject = { readonly [key: string]: unknown };

export const initializeAcp = (conn: AcpConnection) =>
  conn.request("initialize", {
    protocolVersion: 1,
    clientCapabilities: {},
    clientInfo: { name: "hiramake", version: "0.0.1" },
  });

export const closeAcpSession = (conn: AcpConnection, sessionId: string) =>
  conn.request("session/close", { sessionId }).pipe(Effect.timeoutOption("500 millis"), Effect.ignore);

/** The server's own tools, as `session/new` and `session/resume` take them. */
export const acpMcpServers = (mcp: McpAccess) => [
  {
    type: "http",
    name: MCP_SERVER_NAME,
    url: mcp.url,
    headers: [{ name: "Authorization", value: mcp.authorization }],
  },
];

/** What the answer to `initialize` says the agent can take. */
export const parseCapabilities = (initialized: unknown) => {
  const agent = Predicate.isObject(initialized) ? initialized.agentCapabilities : undefined;
  const prompt = Predicate.isObject(agent) ? agent.promptCapabilities : undefined;
  const session = Predicate.isObject(agent) ? agent.sessionCapabilities : undefined;
  return {
    images: Predicate.isObject(prompt) && prompt.image === true,
    additionalDirectories: Predicate.isObject(session) && Predicate.isObject(session.additionalDirectories),
  };
};

/** The answer to `session/new` or `session/resume`, which has to name the session. */
export const requireSession = (answer: unknown): Effect.Effect<AcpObject & { readonly sessionId: string }, AcpError> =>
  Predicate.isObject(answer) && Predicate.isString(answer.sessionId)
    ? Effect.succeed({ ...answer, sessionId: answer.sessionId })
    : Effect.fail(new AcpError({ message: "ACP session response missing sessionId" }));

/** Opens a session in `cwd` that belongs to no thread, and closes it once `use` is done. */
export const withAcpProbe = <A>(
  transportFactory: AcpTransportFactory,
  {
    args,
    cwd,
    meta,
    onNotification = () => Effect.void,
    onRequest = () => Effect.fail(new AcpError({ code: -32601, message: "Unsupported outside a thread" })),
  }: {
    readonly args: ReadonlyArray<string>;
    readonly cwd: string;
    /** The agent's own options for the session. */
    readonly meta?: AcpObject | undefined;
    readonly onNotification?: ((method: string, params: unknown) => Effect.Effect<void>) | undefined;
    readonly onRequest?: ((method: string, params: unknown) => Effect.Effect<unknown, AcpError>) | undefined;
  },
  use: (session: {
    readonly conn: AcpConnection;
    readonly sessionId: string;
    /** The answer to `session/new`. */
    readonly opened: AcpObject;
  }) => Effect.Effect<A, AcpError>,
) =>
  Effect.scoped(
    Effect.gen(function* () {
      const transport = yield* transportFactory({ args, cwd }).pipe(
        Effect.tap((t) => Effect.addFinalizer(() => t.close)),
      );
      const conn = yield* connectAcp({ transport, onNotification, onRequest, onClosed: () => Effect.void });
      yield* initializeAcp(conn);
      const opened = yield* Effect.flatMap(
        conn.request("session/new", { cwd, mcpServers: [], ...(meta !== undefined ? { _meta: meta } : {}) }),
        requireSession,
      );
      const { sessionId } = opened;
      const result = yield* use({ conn, sessionId, opened });
      yield* closeAcpSession(conn, sessionId);
      return result;
    }),
  );

/**
 * The message, an ACP link to each file or folder it mentions that exists, the files sent with it, and what else the
 * session has to be told (`context`). The message stays first, where a skill is.
 */
export const acpPromptBlocks = Effect.fnUntraced(function* (
  fs: FileSystem.FileSystem,
  path: Path.Path,
  session: { readonly cwd: string; readonly supportsImages: boolean },
  input: TurnInput,
  context: ReadonlyArray<string>,
) {
  const text = textForAgent(input);
  const links = yield* Effect.forEach(parseFileMentions(text), (mention) => {
    const target = path.resolve(session.cwd, mention);
    return fs.exists(target).pipe(
      Effect.orElseSucceed(() => false),
      Effect.map((exists) =>
        exists ? [{ type: "resource_link", uri: pathToFileURL(target).href, name: mention }] : [],
      ),
    );
  });
  const attached = input.files.map(({ attachment: { name, mimeType, size }, path, imageData }) => {
    const uri = pathToFileURL(path).href;
    return imageData !== null && session.supportsImages
      ? { type: "image", mimeType, data: imageData, uri }
      : { type: "resource_link", uri, name, size, ...(mimeType !== "" ? { mimeType } : {}) };
  });
  return [
    ...(text !== "" ? [{ type: "text", text }] : []),
    ...links.flat(),
    ...attached,
    ...context.map((text) => ({ type: "text", text })),
  ];
});

function flattenConfigSelectOptions(raw: unknown): ReadonlyArray<AcpObject> {
  if (!Array.isArray(raw)) return [];
  const items: Array<AcpObject> = [];
  for (const entry of raw) {
    if (!Predicate.isObject(entry)) continue;
    if (Array.isArray(entry.options)) {
      for (const sub of entry.options) {
        if (Predicate.isObject(sub)) items.push(sub);
      }
    } else {
      items.push(entry);
    }
  }
  return items;
}

export interface AcpConfigState {
  readonly hasModelConfig: boolean;
  readonly modelId: string | undefined;
  readonly models: ReadonlyArray<ProviderModel>;
  readonly hasEffortConfig: boolean;
  readonly effort: EffortLevel | undefined;
  readonly effortOptions: ReadonlyArray<EffortLevel>;
}

/** The configuration in the answer to a change of it. */
export const configOf = (answer: unknown, effortOption: string): AcpConfigState | undefined =>
  Predicate.isObject(answer) ? parseAcpConfigState(answer.configOptions, effortOption) : undefined;

export const toProviderModel = (id: string, { name, description }: AcpObject): ProviderModel => ({
  id,
  name: Predicate.isString(name) && name.trim() !== "" ? name : id,
  ...(Predicate.isString(description) && description.trim() !== "" ? { description } : {}),
});

/** `effortOption` is the id under which the agent lists the effort. */
export function parseAcpConfigState(configOptions: unknown, effortOption: string): AcpConfigState {
  let hasModelConfig = false;
  let modelId: string | undefined;
  const models: Array<ProviderModel> = [];

  let hasEffortConfig = false;
  let effort: EffortLevel | undefined;
  const effortOptions: Array<EffortLevel> = [];

  for (const entry of Array.isArray(configOptions) ? configOptions : []) {
    if (!Predicate.isObject(entry) || !Predicate.isString(entry.id)) continue;
    if (entry.id === "model") {
      hasModelConfig = true;
      if (Predicate.isString(entry.currentValue)) {
        modelId = entry.currentValue;
      }
      for (const opt of flattenConfigSelectOptions(entry.options)) {
        if (Predicate.isString(opt.value)) models.push(toProviderModel(opt.value, opt));
      }
    } else if (entry.id === effortOption) {
      hasEffortConfig = true;
      effort = isEffortLevel(entry.currentValue) ? entry.currentValue : undefined;
      for (const opt of flattenConfigSelectOptions(entry.options)) {
        if (isEffortLevel(opt.value) && !effortOptions.includes(opt.value)) effortOptions.push(opt.value);
      }
    }
  }

  return { hasModelConfig, modelId, models, hasEffortConfig, effort, effortOptions };
}

/**
 * The commands an `available_commands_update` lists. ACP doesn't say where each comes from, but an agent may
 * (`isBuiltin`).
 */
export function parseAvailableCommands(
  params: unknown,
  isBuiltin: (command: AcpObject) => boolean = () => false,
): ReadonlyArray<ProviderSkill> | undefined {
  if (!Predicate.isObject(params) || !Predicate.isObject(params.update)) return undefined;
  const { update } = params;
  if (update.sessionUpdate !== "available_commands_update" || !Array.isArray(update.availableCommands)) {
    return undefined;
  }
  const skills = new Map<string, ProviderSkill>();
  for (const item of update.availableCommands) {
    if (!Predicate.isObject(item) || !Predicate.isString(item.name) || skills.has(item.name)) continue;
    skills.set(item.name, {
      name: item.name,
      description: Predicate.isString(item.description) ? item.description : "",
      builtin: isBuiltin(item),
    });
  }
  return [...skills.values()];
}

export function extractChunkText(content: unknown): string {
  if (Predicate.isObject(content) && content.type === "text" && Predicate.isString(content.text)) {
    return content.text;
  }
  return "";
}

export const isToolOver = ({ status }: AcpObject): boolean => status === "completed" || status === "failed";

interface PermissionOption {
  readonly optionId: string;
  readonly name?: string;
  readonly kind?: string;
}

/** The options that a `session/request_permission` gives the user. */
export function parsePermissionOptions(params: unknown): ReadonlyArray<PermissionOption> {
  const result: Array<PermissionOption> = [];
  const options = Predicate.isObject(params) && Array.isArray(params.options) ? params.options : [];
  for (const item of options) {
    if (!Predicate.isObject(item) || !Predicate.isString(item.optionId)) continue;
    result.push({
      optionId: item.optionId,
      ...(Predicate.isString(item.name) ? { name: item.name } : {}),
      ...(Predicate.isString(item.kind) ? { kind: item.kind } : {}),
    });
  }
  return result;
}

function normalizeAcpOptionKind(option: PermissionOption): ApprovalOptionKind {
  switch (option.kind) {
    case "allow_once":
    case "allow_always":
    case "reject_once":
    case "reject_always":
      return option.kind;
    default: {
      const text = `${option.optionId} ${option.name ?? ""}`;
      if (/(deny|reject)/i.test(text)) {
        return /always/i.test(text) ? "reject_always" : "reject_once";
      }
      return /always/i.test(text) ? "allow_always" : "allow_once";
    }
  }
}

function defaultAcpOptionLabel(kind: ApprovalOptionKind): string {
  const t = serverMessages();
  switch (kind) {
    case "allow_once":
      return t("approval.allowOnce");
    case "allow_always":
      return t("approval.allowAlways");
    case "reject_once":
      return t("approval.rejectOnce");
    case "reject_always":
      return t("approval.rejectAlways");
  }
}

export function toApprovalOptions(parsedOptions: ReadonlyArray<PermissionOption>): ReadonlyArray<ApprovalOption> {
  return parsedOptions.map((o) => {
    const kind = normalizeAcpOptionKind(o);
    const label = o.name !== undefined && o.name.trim() !== "" ? o.name : defaultAcpOptionLabel(kind);
    return {
      id: o.optionId,
      label,
      kind,
    };
  });
}

const CANCELLED = { outcome: { outcome: "cancelled" } };

/** What a `session/request_permission` is answered with once the user has said something to it. */
export const permissionOutcome = (
  options: ReadonlyArray<ApprovalOption>,
  answer: { readonly decision: Decision; readonly optionId?: string | undefined; readonly cancelled: boolean },
) => {
  if (answer.cancelled) return CANCELLED;
  // Never an option that says otherwise than the user: without a fitting one, nothing is picked.
  const [once, always] =
    answer.decision === "allow" ? ["allow_once", "allow_always"] : ["reject_once", "reject_always"];
  const picked =
    options.find(({ id }) => id === answer.optionId) ??
    options.find(({ kind }) => kind === once) ??
    options.find(({ kind }) => kind === always);
  return picked === undefined ? CANCELLED : { outcome: { outcome: "selected", optionId: picked.id } };
};

/** Answers whatever the agent asks outside a thread: no, as nobody is there to say yes. */
export const refuseAcpRequest = (method: string, params: unknown): Effect.Effect<unknown, AcpError> => {
  const reject =
    method === "session/request_permission"
      ? parsePermissionOptions(params).find(({ kind }) => kind === "reject_once" || kind === "reject_always")
      : undefined;
  return reject === undefined
    ? Effect.fail(new AcpError({ code: -32601, message: `Unsupported client method: ${method}` }))
    : Effect.succeed({ outcome: { outcome: "selected", optionId: reject.optionId } });
};

/** The text in the content of a tool call, with a word for what is not text. */
export function toolContentText(content: unknown): string {
  const parts: Array<string> = [];
  for (const item of Array.isArray(content) ? content : []) {
    if (!Predicate.isObject(item)) continue;
    if (
      item.type === "content" &&
      Predicate.isObject(item.content) &&
      item.content.type === "text" &&
      Predicate.isString(item.content.text)
    ) {
      parts.push(item.content.text);
    } else if (item.type === "text" && Predicate.isString(item.text)) {
      parts.push(item.text);
    } else if (item.type === "diff" && Predicate.isString(item.path)) {
      parts.push(`[diff: ${item.path}]`);
    } else if (item.type === "terminal" && Predicate.isString(item.terminalId)) {
      parts.push(`[terminal: ${item.terminalId}]`);
    }
  }
  return parts.join("\n");
}

export function extractToolOutput(rawOutput: unknown, content: unknown): string {
  if (Predicate.isString(rawOutput)) return rawOutput;
  if (Predicate.isObject(rawOutput) && Predicate.isString(rawOutput.output)) {
    return rawOutput.output;
  }
  if (rawOutput !== undefined && rawOutput !== null) {
    return JSON.stringify(rawOutput, null, 2);
  }
  return toolContentText(content);
}
