## Resolution
1. Before editing, inspect the conflicted files and the changes on both sides.
2. Resolve all conflicts while preserving the intended behavior of both sides.
3. Run `git diff --check` to confirm no conflict markers remain. Run typechecks and tests if the repository has them.
4. Stage the resolved files and complete the operation in progress. For a merge, commit with `git commit --no-edit`.
