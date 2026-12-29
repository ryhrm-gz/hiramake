## Preparation
1. Check for uncommitted changes with `git status --short`. Do not touch them; if they block the merge, stop and report.
2. Run `git fetch {remote} {base}`. If `{remote}` does not have `{base}`, merge only the local `{base}` in the next step.
3. Run `git merge --no-edit {remote}/{base}`. Then, if local `{base}` still has commits not yet included (`git log HEAD..{base}`), also run `git merge --no-edit {base}`. If conflicts occur at either step, resolve them and commit using the steps under "Resolution" before continuing.
