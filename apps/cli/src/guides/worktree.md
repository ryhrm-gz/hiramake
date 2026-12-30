# Worktrees

Read this before you create or remove a worktree.

## When

Create one only when the user explicitly asks for a new worktree or a new branch ("do this in a new worktree", "fix it on another branch"). A large task, parallel work or a wish to keep changes apart is no such request: work where you are, and suggest a worktree if you think one would help. Don't use `git worktree` in its place: the app would not show it or run the repository's setup in it.

## Two ways

1. **Only the worktree.** You go on with the work yourself, in the folder it prints.

       hrmk worktree create --branch fix/login-redirect --title "Fix the login redirect"

   Use this when the user asks _you_ to do something in a new worktree. Your shell does not move there by itself: use the printed path in your commands and edits. Without `--branch` it gets a random name; give one that says what the work is, unless the user named it. The title is what the app lists the worktree by: a few words that say what the work is, in the user's language. It is required here.

2. **The worktree and a thread that works in it.** Another agent does the work, next to this thread.

       hrmk worktree create --prompt "..."
       hrmk worktree create --from-file task.md

   Use this only when the user also asks for another thread or agent. Read `hrmk instructions thread` first: it says how to write the prompt. The branch is named after the prompt a moment later, so `hrmk worktree list` shows its final name. The worktree goes by the title of that thread, so leave `--title` out.

## What it starts from

The new branch starts from the commit that is checked out in the repository's main worktree, which the output names (`base`). It has neither uncommitted changes nor the commits of the branch you are on. If the work needs them, tell the user before you create it, and ask how they want it.

All worktrees of a repository share one `git stash`. In a worktree, set work aside with a commit and not with the stash, and never `git stash pop` or `drop` an entry that is not yours.

For another repository, name it: `--repo <name or folder>` (`hrmk repo list`). The repository's setup command, if there is one, runs on its own after the creation; `hrmk worktree list` shows `setup: running` until it is done.

If the creation fails, say so. Don't work in the current folder instead, and don't try other names until one works.

## Removing

    hrmk worktree discard <path>

Remove one only when the user asks for it ("clean up the merged worktrees"), or when you created it by mistake in this turn. The app lets you remove a worktree

- nothing was done in: no thread, no uncommitted changes and no commits of its own, or
- whose work is all merged, into the branch it started from or by its pull request on GitHub, with nothing uncommitted.

It refuses any other, and one with a thread that is at work or has messages waiting, which goes for the worktree you are in yourself. Only the user removes those, in the app. Tell them which stayed and why, and don't get around it: neither commit, merge or stash what is in the way, nor stop a thread, nor use `git worktree remove`.

To clean up, take those that `hrmk worktree list` shows with `merged: yes`, and leave the unused ones unless the user means them too. The list can be a few minutes behind GitHub, but `discard` asks it anew: if the user says that one was merged, try it. A squashed pull request can't be told from unmerged work while GitHub can't be reached. Say at the end which ones you removed.

What runs in the worktree's terminals ends with it. Its threads can still be read, but not written to any more. If the user's settings say so, they are deleted along with it, and so is its branch.

If the repository has a teardown command, it runs in the worktree first, which can take up to five minutes. If it fails, the worktree stays and the output says why. Tell the user then, and don't remove the folder in another way.
