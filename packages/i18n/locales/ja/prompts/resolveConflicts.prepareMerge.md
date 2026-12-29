## 準備
1. `git status --short` で未コミットの変更を確認する。変更には触れず、マージの妨げになるなら、そこで止めて報告する。
2. `git fetch {remote} {base}` を実行する。`{remote}` に `{base}` がなければ、次の手順ではローカルの `{base}` だけをマージする。
3. `git merge --no-edit {remote}/{base}` を実行する。続けて、ローカルの `{base}` にまだ取り込んでいないコミットがあれば（`git log HEAD..{base}`）、`git merge --no-edit {base}` も実行する。競合したら、そのつど「解決」の手順で解決してコミットしてから続ける。
