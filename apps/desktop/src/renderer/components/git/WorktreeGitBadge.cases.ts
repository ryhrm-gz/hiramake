import { Case } from "effect/ui/testing"
import { gitLayer, makeGitStatus, modifiedFile } from "../../fixtures/git"
import { FIXTURE_CWD } from "../../fixtures/workspace"
import { WorktreeGitBadgeNoDeps } from "./WorktreeGitBadge"

const files = (n: number) => Array.from({ length: n }, (_, i) => modifiedFile(`src/file-${i}.ts`, 1, 1))
const sidebar = { path: FIXTURE_CWD, connected: true, variant: "sidebar" as const }
const tabAction = { ...sidebar, variant: "tabAction" as const }
const tracking = { upstream: "origin/main" }

export const WorktreeGitBadgeCases = Case.make(WorktreeGitBadgeNoDeps, {
  changes: { props: sidebar, layer: gitLayer({ status: makeGitStatus(FIXTURE_CWD, { files: files(4) }) }) },
  aheadBehind: {
    props: sidebar,
    layer: gitLayer({ status: makeGitStatus(FIXTURE_CWD, { ...tracking, ahead: 3, behind: 12 }) }),
  },
  both: {
    props: sidebar,
    layer: gitLayer({ status: makeGitStatus(FIXTURE_CWD, { ...tracking, ahead: 1, files: files(128) }) }),
  },
  clean: { props: sidebar, layer: gitLayer({ status: makeGitStatus(FIXTURE_CWD) }) },
  tabCount: { props: tabAction, layer: gitLayer({ status: makeGitStatus(FIXTURE_CWD, { files: files(7) }) }) },
  tabCountLarge: {
    props: tabAction,
    layer: gitLayer({ status: makeGitStatus(FIXTURE_CWD, { files: files(1), totalFiles: 1240 }) }),
  },
})
