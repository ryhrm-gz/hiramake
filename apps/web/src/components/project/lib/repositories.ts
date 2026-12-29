import { orderedRepositories, repositoryName, type WorkspaceState } from "@hiramake/protocol";
import { tildePath } from "../../../state/WorkspaceState";
import type { PickableRepository } from "../RepositoryList";

/** All on the list, for the user to pick those of a project from. */
export const pickableRepositories = (
  workspace: WorkspaceState,
  homeDir: string | null,
): ReadonlyArray<PickableRepository> =>
  orderedRepositories(workspace).map((repository) => ({
    repositoryId: repository.repositoryId,
    name: repositoryName(repository),
    folder: tildePath(repository.cwd, homeDir),
  }));
