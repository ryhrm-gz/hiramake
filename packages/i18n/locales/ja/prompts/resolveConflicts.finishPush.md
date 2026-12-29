## 仕上げ
1. `git rev-parse --abbrev-ref --symbolic-full-name @{upstream}` で upstream を確認し、明示的にプッシュする。
   - upstream がない: `git push --set-upstream {remote} HEAD`
   - upstream が `{remote}/{branch}`: `git push`
   - upstream がそれ以外のブランチ: `git push {remote} HEAD`
2. `{branch}` が `{remote}` の同じ名前のブランチにプッシュされていることを確認する。

リモートブランチに、まだローカルへ取り込んでいないコミットがあってプッシュを拒否されたら、勝手に取り込まず、そこで止めて報告する。
