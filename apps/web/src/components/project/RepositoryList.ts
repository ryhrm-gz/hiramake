import { Schema } from "effect";
import type { Html } from "effect/ui/html";
import { checkbox } from "../kit/Check";

/** A repository that a project can be about. */
export const PickableRepository = Schema.Struct({
  repositoryId: Schema.String,
  name: Schema.String,
  /** Its folder, as it is shown. */
  folder: Schema.String,
});
export type PickableRepository = typeof PickableRepository.Type;

/** `ul > li > label`: the repositories to tick those of a project in. */
export const RepositoryList = <M>(
  h: Html.H<M>,
  {
    repositories,
    picked,
    isDisabled,
    onPick,
  }: {
    readonly repositories: ReadonlyArray<PickableRepository>;
    readonly picked: ReadonlyArray<string>;
    readonly isDisabled: (repositoryId: string) => boolean;
    /** All that are picked then, in the order of the list. */
    readonly onPick: (picked: ReadonlyArray<string>) => M;
  },
) =>
  h.ul
    .class("max-h-52 overflow-y-auto rounded-xl border border-ui py-1")
    .children(
      repositories.map(({ repositoryId, name, folder }) =>
        h.li.key(repositoryId).children(
          h.label.class("flex items-center gap-2 min-h-8 px-2.5 text-sm cursor-pointer hover:bg-bg-2").children(
            checkbox(h, {
              key: repositoryId,
              checked: picked.includes(repositoryId),
              disabled: isDisabled(repositoryId),
              onToggle: (checked) =>
                onPick(
                  repositories
                    .map((repository) => repository.repositoryId)
                    .filter((id) => (id === repositoryId ? checked : picked.includes(id))),
                ),
            }),
            h.span.class("shrink-0 max-w-2/3 truncate").children(name),
            h.span.attr("title", folder).class("min-w-0 truncate text-xs text-tx-2").children(folder),
          ),
        ),
      ),
    );
