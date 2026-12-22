import gitCommitSvg from "@tabler/icons/outline/git-commit.svg" with { type: "text" };
import gitMergeSvg from "@tabler/icons/outline/git-merge.svg" with { type: "text" };
import gitPullRequestSvg from "@tabler/icons/outline/git-pull-request.svg" with { type: "text" };
import cloudUploadSvg from "@tabler/icons/outline/cloud-upload.svg" with { type: "text" };
import downloadSvg from "@tabler/icons/outline/download.svg" with { type: "text" };
import uploadSvg from "@tabler/icons/outline/upload.svg" with { type: "text" };
import wandSvg from "@tabler/icons/outline/wand.svg" with { type: "text" };
import { defineIcon } from "../icon/Icon";
import type { GitOperation } from "./lib/gitOperations";

/** The icon of each git operation, wherever it is named. */
export const GitOperationIcons = {
  commit: defineIcon(gitCommitSvg),
  commitAndPush: defineIcon(cloudUploadSvg),
  push: defineIcon(uploadSvg),
  createPullRequest: defineIcon(gitPullRequestSvg),
  mergeFromBase: defineIcon(downloadSvg),
  mergeIntoBase: defineIcon(gitMergeSvg),
  resolveConflicts: defineIcon(wandSvg),
} as const satisfies Record<GitOperation, unknown>;
