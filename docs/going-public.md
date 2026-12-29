# Going public

The owner's checklist for making the repository and the image public. Every step is done by hand, in order: none of
it is for CI or a coding agent. Once something has been public, assume it has been copied.

## 1. Before you commit

- [ ] In the clone you commit from, `git config user.name` is your handle and `git config user.email` its
      `users.noreply.github.com` address. A fresh clone uses the machine's global identity.
- [ ] Merge pull requests locally under that identity, or set your GitHub profile name to what may appear in public
      first: GitHub's merge button writes your profile display name into the merge commit.

## 2. Look once more

- [ ] Read the authors, committers, commit messages and tags:
  ```bash
  git log --all --format='%an <%ae> | %cn <%ce>' | sort -u
  git log --all --format=%B
  git for-each-ref refs/tags --format='%(refname:short) | %(taggername) %(taggeremail) | %(contents)'
  ```
- [ ] Search the tracked files for your own terms (name, street, town, hostnames):
      `git grep -n -i -w -e <term>`. Pull request text and Actions logs become public too: read them.
- [ ] Look at every picture in `docs/screenshots`: sample data only (Alex, Sam, Chicago, gradient photos).

## 3. Finish the repository

- [ ] Every `actions/*` and `docker/*` step in `.github/workflows` stays pinned to a full commit SHA, with the
      version in a comment (`uses: actions/checkout@<sha> # v5`). Dependabot proposes the updates.
- [ ] Follow the README's iCloud and Google calendar-link steps in the current apps, and correct any that moved.
- [ ] Copy one HEIC photo from an iPhone to the `photos` share. It appears on the screen, and the container log
      names no error for it.

## 4. Switch to public

- [ ] Making the package public also exposes every old version (`edge`, `sha-…`, untagged). Delete the ones you do
      not want first, but keep the untagged ones that are the per-platform images of a tag you keep, or that tag
      stops pulling.
- [ ] Make the GHCR package `glimly` public (package settings → change visibility). This cannot be undone.
- [ ] Make the repository public. Forks and clones made from then on cannot be recalled, even if you make it
      private again.
- [ ] Enable **Private vulnerability reporting** in the repository's Security settings. [SECURITY.md](../SECURITY.md)
      links to it.

## 5. Afterwards

- [ ] On the Pi, run `docker logout ghcr.io`, then delete the read-only token on GitHub. Delete any git credential
      you saved on the Pi for the clone too.
- [ ] Still on the Pi, check that anonymous pulls work: `docker pull ghcr.io/erenufuktepe/glimly:stable`.
- [ ] The next morning, check `update.log`: the nightly update ran and has no `pull of … failed` line.
- [ ] From a computer that is not signed in to GitHub, open the repository and follow the README's clone step.
- [ ] Remove the "while private" text, which no longer applies: the paragraph in [README.md](../README.md), and in
      [install.md](install.md) the clone note and the **While the image is private** section, with the links to it.
      `setup.sh`'s help and pull error mention it too.
