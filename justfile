set shell := ["bash", "-euo", "pipefail", "-c"]
set positional-arguments := true

# Create and bootstrap a sibling worktree for a new or existing branch.
ws branch:
    #!/usr/bin/env bash
    set -euo pipefail
    branch="$1"
    primary="$(dirname "$(git rev-parse --path-format=absolute --git-common-dir)")"
    slug="${branch//\//-}"
    target="$(dirname "$primary")/$(basename "$primary")--$slug"
    reference="$(dirname "$primary")/leyline"

    if git show-ref --verify --quiet "refs/heads/$branch"; then
        git worktree add "$target" "$branch"
    else
        git worktree add -b "$branch" "$target"
    fi

    if git -C "$reference" rev-parse --git-dir >/dev/null 2>&1; then
        (cd "$target" && LEYLINE_REFERENCE="$reference" FORGE_REFERENCE="$reference/forge" bun run bootstrap)
    else
        (cd "$target" && bun run bootstrap)
    fi

    echo "Ready: $target"

# Remove a worktree `ws` made, by branch or path, once nothing in it would be lost.
ws-rm target:
    #!/usr/bin/env bash
    set -euo pipefail
    target="$1"
    refuse() { echo "ws-rm: refusing to remove $path: $*" >&2; exit 1; }
    primary="$(dirname "$(git rev-parse --path-format=absolute --git-common-dir)")"

    # A path, or the worktree that has the branch checked out.
    path=""
    if [[ -d "$target" ]]; then
        path="$(cd "$target" && git rev-parse --show-toplevel)"
    else
        path="$(git worktree list --porcelain | awk -v ref="refs/heads/$target" '
            /^worktree / { wt = substr($0, 10) }
            $0 == "branch " ref { print wt }')"
    fi
    if [[ -z "$path" ]]; then
        echo "ws-rm: no worktree at or on $target (see git worktree list)" >&2
        exit 1
    fi
    if [[ "$path" == "$primary" ]]; then
        refuse "it is the primary checkout"
    fi
    if ! git worktree list --porcelain | grep -qxF "worktree $path"; then
        refuse "it is not a worktree of this repository"
    fi
    if [[ "$path" == "$(git rev-parse --show-toplevel)" ]]; then
        refuse "it is the current checkout; run ws-rm from another one"
    fi

    # Each submodule, at any depth, has its own repository inside this worktree, removed with
    # it. Refuse while one holds uncommitted or untracked files, a head, pin or local branch that
    # is on none of its remote branches, or a stash. Ignored files (dependencies, build output,
    # local state) are not kept. Leyline's build links forge/.m2-local, a symlink Forge's
    # `.m2-local/` ignore pattern misses, so it is skipped like an ignored file.
    nested="$(git -C "$path" submodule --quiet foreach --recursive '
        on_remote() { [ -n "$(git for-each-ref --contains "$1" --count 1 refs/remotes)" ]; }
        out="$(git status --porcelain --ignore-submodules=all | grep -vxF "?? .m2-local" || true)"
        on_remote HEAD || out="$out
    HEAD $(git rev-parse HEAD) is on none of its remote branches"
        # The pin committed in the parent HEAD, and the staged one when it differs.
        pins="$(git -C "$toplevel" rev-parse "HEAD:$sm_path")"
        [ "$sha1" = "$pins" ] || pins="$pins $sha1"
        for pin in $pins; do
            on_remote "$pin" || out="$out
    pinned commit $pin is on none of its remote branches"
        done
        out="$out
    $(git for-each-ref --format="%(refname:short)" refs/heads | while read -r name; do
            on_remote "refs/heads/$name" || echo "local branch $name is on none of its remote branches"
        done)"
        ! git rev-parse --quiet --verify refs/stash >/dev/null || out="$out
    holds stashed changes"
        out="$(printf "%s\n" "$out" | sed "/^$/d")"
        [ -z "$out" ] || printf "%s:\n%s\n" "$displaypath" "$out"')"
    if [[ -n "$nested" ]]; then
        refuse "uncommitted, untracked, unpushed or stashed work in submodules:"$'\n'"$nested"
    fi
    dirty="$(git -C "$path" status --porcelain --ignore-submodules=all)"
    if [[ -n "$dirty" ]]; then
        refuse "uncommitted or untracked changes:"$'\n'"$dirty"
    fi

    # The head must be on a remote branch, in origin/main, or the head of a merged pull request
    # (a squash merge leaves the head outside main once its branch is deleted).
    git -C "$path" fetch --quiet origin || echo "ws-rm: fetch failed; checking known remote refs" >&2
    head="$(git -C "$path" rev-parse HEAD)"
    branch="$(git -C "$path" symbolic-ref --quiet --short HEAD || true)"
    pushed=""
    if [[ -n "$(git -C "$path" for-each-ref --contains "$head" --count 1 refs/remotes)" ]]; then
        pushed="on a remote branch"
    elif git -C "$path" merge-base --is-ancestor "$head" origin/main; then
        pushed="merged into origin/main"
    elif [[ -n "$branch" ]] && command -v gh >/dev/null &&
        (cd "$path" && gh pr list --head "$branch" --state merged --json headRefOid \
            --jq '.[].headRefOid' 2>/dev/null) | grep -qx "$head"; then
        pushed="the head of a merged pull request"
    fi
    if [[ -z "$pushed" ]]; then
        refuse "HEAD ${head:0:10}${branch:+ ($branch)} is on no remote branch, not in origin/main and not a merged pull request head; push it first"
    fi

    echo "ws-rm: $path is clean and its HEAD is $pushed; removing"
    git worktree remove --force "$path"
    git worktree prune
    echo "Removed: $path${branch:+ (branch $branch kept)}"
