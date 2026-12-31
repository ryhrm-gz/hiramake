import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** A job of GitHub Actions as GitHub tells of it. */
export const checkRun = (name: string, conclusion: string, run = 1, workflow = "CI") => ({
  __typename: "CheckRun",
  name,
  status: conclusion === "" ? "IN_PROGRESS" : "COMPLETED",
  conclusion: conclusion || null,
  startedAt: "2026-12-27T00:00:00Z" as string | null,
  completedAt: conclusion === "" ? null : "2026-12-27T00:01:05Z",
  detailsUrl: `https://github.com/acme/app/actions/runs/${run}/job/2`,
  checkSuite: { workflowRun: { workflow: { name: workflow } } },
});

/** `checks` as those of a pull request's last commit. */
export const rollup = (...checks: ReadonlyArray<object>) => ({ statusCheckRollup: { contexts: { nodes: checks } } });

/** An open pull request from `feat` as GitHub tells of it, whose commits are `oids`. */
export const listed = (number: number, oids: ReadonlyArray<string>, rest: object = {}) => ({
  number,
  title: "Add a thing",
  url: `https://github.com/acme/app/pull/${number}`,
  state: "OPEN",
  mergedAt: null,
  isDraft: false,
  headRefName: "feat",
  baseRefName: "main",
  headRefOid: oids.at(-1),
  commits: { nodes: oids.map((oid) => ({ commit: { oid } })) },
  additions: 3,
  deletions: 1,
  changedFiles: 2,
  statusCheckRollup: null,
  reviewDecision: null,
  latestReviews: { nodes: [] as ReadonlyArray<object> },
  mergeable: "MERGEABLE",
  mergeStateStatus: "CLEAN",
  autoMergeRequest: null,
  ...rest,
});

interface Told {
  readonly pullRequests: ReadonlyArray<object>;
  /** The branches that GitHub has an error for in place of an answer. */
  readonly broken: ReadonlyArray<string>;
  /** Printed in place of any answer. */
  readonly stdout: string | null;
  readonly stderr: string;
  readonly exitCode: number;
  readonly headers: Readonly<Record<string, string | number>>;
}

/** Runs as `gh`. It gets the folder with what it was told, and `gh`'s own arguments. */
const main = async (dir: string, args: ReadonlyArray<string>) => {
  const { appendFileSync, existsSync, readFileSync } = await import("node:fs");
  const refuse = (stderr: string, exitCode: number) => {
    process.stderr.write(stderr);
    process.exitCode = exitCode;
  };
  const told: Told = JSON.parse(readFileSync(`${dir}/told`, "utf8"));
  const command = args.slice(0, 2).join(" ");
  if (command === "repo view") {
    if (told.exitCode !== 0) return refuse(told.stderr, told.exitCode);
    return process.stdout.write(JSON.stringify({ url: "https://github.com/acme/app" }));
  }
  if (command !== "api graphql") {
    appendFileSync(`${dir}/done`, `${args.join(" ")}\n`);
    if (existsSync(`${dir}/refusal`)) refuse(readFileSync(`${dir}/refusal`, "utf8"), 1);
    return;
  }
  const { variables } = JSON.parse(await Bun.stdin.text()) as { variables: Record<string, string> };
  const branches = Object.entries(variables).flatMap(([name, value]) => {
    const alias = /^(.+)_branch$/.exec(name)?.[1];
    return alias === undefined ? [] : [{ alias, branch: value }];
  });
  appendFileSync(`${dir}/reads`, `${JSON.stringify(branches.map(({ branch }) => branch).sort())}\n`);
  const head = ["HTTP/2.0 200 OK", ...Object.entries(told.headers).map(([name, value]) => `${name}: ${value}`)];
  const broken = branches.filter(({ branch }) => told.broken.includes(branch));
  const data = Object.fromEntries(
    branches.map((item) => [
      item.alias,
      broken.includes(item)
        ? null
        : {
            mergeCommitAllowed: true,
            squashMergeAllowed: true,
            rebaseMergeAllowed: false,
            autoMergeAllowed: true,
            viewerDefaultMergeMethod: "MERGE",
            pullRequests: {
              nodes: told.pullRequests.filter((node) => "headRefName" in node && node.headRefName === item.branch),
            },
          },
    ]),
  );
  const errors = broken.map(({ alias }) => ({ message: "Could not resolve to a Repository", path: [alias] }));
  const answer = JSON.stringify({ data, ...(errors.length > 0 ? { errors } : {}) });
  process.stdout.write(`${head.join("\r\n")}\r\n\r\n${told.stdout ?? answer}`);
  if (told.exitCode !== 0 || errors.length > 0) refuse(told.stderr, told.exitCode || 1);
};

/** A `gh` in the new folder `dir` that answers what it is told to, of a repository that allows squashes and merges. */
export const fakeGitHub = (dir: string) => {
  mkdirSync(dir, { recursive: true });
  const command = join(dir, "gh");
  const linesOf = (name: string) => {
    const file = join(dir, name);
    return existsSync(file) ? readFileSync(file, "utf8").trim().split("\n") : [];
  };
  const tell = (told: Partial<Told>) => {
    const usual: Told = { pullRequests: [], broken: [], stdout: null, stderr: "", exitCode: 0, headers: {} };
    writeFileSync(join(dir, "told"), JSON.stringify({ ...usual, ...told }));
  };
  tell({});
  writeFileSync(
    command,
    `#!${process.execPath}\nawait (${main.toString()})(${JSON.stringify(dir)}, process.argv.slice(2));\n`,
    { mode: 0o755 },
  );
  return {
    command,
    tell,
    has: (...pullRequests: ReadonlyArray<object>) => tell({ pullRequests }),
    /** Prints nothing but `stderr`. */
    fails: (stderr: string, { exitCode = 1, headers = {} }: Partial<Told> = {}) =>
      tell({ stdout: "", stderr, exitCode, headers }),
    /** Has everything refused that does not only read. */
    refuse: (message: string) => writeFileSync(join(dir, "refusal"), message),
    /** What `gh` was run with so far, but for what only reads. */
    done: () => linesOf("done"),
    /** The branches of each query so far. */
    reads: (): ReadonlyArray<ReadonlyArray<string>> => linesOf("reads").map((line) => JSON.parse(line)),
  };
};
