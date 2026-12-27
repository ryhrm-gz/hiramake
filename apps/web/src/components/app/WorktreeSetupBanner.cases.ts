import { Case } from "effect/ui/testing";
import { WorktreeSetupBannerNoDeps } from "./WorktreeSetupBanner";

export const WorktreeSetupBannerCases = Case.make(WorktreeSetupBannerNoDeps, {
  running: {
    props: {
      setup: {
        status: "running",
        command: "bun install\nbun run db:generate",
        output: "",
        error: null,
      },
      connected: true,
      rerunning: false,
      dismissed: false,
    },
  },
  failedWithOutput: {
    props: {
      setup: {
        status: "failed",
        command: "bun install",
        output: "Resolving dependencies...\nerror: package @acme/missing not found\n",
        error: "コマンドが終了コード 1 で失敗しました",
      },
      connected: true,
      rerunning: false,
      dismissed: false,
    },
  },
  failedRerunning: {
    props: {
      setup: {
        status: "failed",
        command: "bun install",
        output: "",
        error: "コマンドが終了コード 1 で失敗しました",
      },
      connected: true,
      rerunning: true,
      dismissed: false,
    },
  },
  completed: {
    props: {
      setup: {
        status: "completed",
        command: "bun install",
        output: "Done in 1.2s",
        error: null,
      },
      connected: true,
      rerunning: false,
      dismissed: false,
    },
  },
});
