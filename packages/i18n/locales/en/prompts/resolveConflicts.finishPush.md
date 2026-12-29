## Finish
1. Check the upstream with `git rev-parse --abbrev-ref --symbolic-full-name @{upstream}` and push explicitly.
   - No upstream: `git push --set-upstream {remote} HEAD`
   - Upstream is `{remote}/{branch}`: `git push`
   - Upstream is another branch: `git push {remote} HEAD`
2. Confirm that `{branch}` is pushed to the branch of the same name on `{remote}`.

If a push is rejected because the remote branch has commits not yet integrated locally, do not pull or merge automatically—stop and report it.
