# Keeping this fork in sync

The **Sync upstream main** workflow checks `ghostfolio/ghostfolio`'s `main` branch weekly and can also be started manually from the Actions tab. It opens or updates the single `sync/upstream-main` pull request; it never merges changes automatically.

Review the pull request and its Build code run before merging. Pay particular attention to fork-specific behavior, including automated dividend import. If the workflow reports merge conflicts, update the sync branch locally and resolve the conflicting files:

```bash
git remote add upstream https://github.com/ghostfolio/ghostfolio.git # only once
git fetch origin
git fetch upstream main
```

Check out the sync branch using the command matching your local state:

- If it already exists locally: `git switch sync/upstream-main`
- If it exists only on the remote: `git switch --track -c sync/upstream-main origin/sync/upstream-main`
- If it does not exist remotely yet: `git switch -c sync/upstream-main origin/main`

Then merge and push:

```bash
git merge --no-edit origin/main
git merge --no-edit upstream/main
git push -u origin sync/upstream-main
```

If either merge stops on conflicts, resolve the files, run `git add <resolved-files>` and `git merge --continue`, then continue with the next merge or push.
Run the workflow manually afterward to refresh the pull request and validation.

The workflow explicitly starts Build code validation because GitHub does not start pull-request workflows for events created with the repository's `GITHUB_TOKEN`. A failed merge is reported in the Actions run, including the files with unresolved conflicts.

This process updates source code only. It does not publish a Docker image; image publishing remains governed by the existing Docker workflow.
