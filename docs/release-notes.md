# Daily release notes

Every release that stayed (a **Publish Forge Web** run with a `deployed-release` artifact) automatically
triggers **Daily release notes**. It inventories the shipped Forge Web and Leyline changes,
writes one entry with DeepSeek V4.1 Flash (`deepseek/deepseek-v4.1-flash`, medium
reasoning effort) in [two steps](#two-steps), validates it and publishes it to
`https://forgeweb.app/whats-new.md`. No review or approval blocks publication.
Forge upstream history is not included. The frontend and backend are inventoried
from their own baseline, and a change already shipped on either side of the
previous release (including through its Leyline pin) is not announced again, so a
full release after a frontend-only one lists only what is new. No agent-session changelog is required.

Public entries are grouped by the London calendar day when production verification
completed. Later deployments regenerate that day's accumulated entry, retaining
previously published outcomes. When a later change makes a published statement
outdated, the prompt asks for its bullet to be rewritten to the current state,
citing both the earlier entry and the newer change. Validation enforces that
every earlier entry stays cited, so none is dropped, and that every change
classified as player is cited by a bullet. A change an earlier same-day entry
already cited is listed again with `announced_in`, the carried bullets that
announce it, and needs no second bullet. Several deploys produce one daily entry. Same-day
updates do not retrigger the popup for players who have already read that date.
The UI fetches the feed when the app loads. Already-open tabs need a reload.

## What an entry looks like

One plain sentence per fix or feature, under **New** or **Fixed**. Nothing checks its length or tone: the
examples in `tools/release/notes/taste.json` teach both. The model writes the lines and decides what is big. Pull requests carry no release-note text or size, and
the maintainer changes a published line with [`correct`](#correcting-a-published-entry). `entry` places a line by its size. `**Name**` marks a card:

```md
## 2026-12-24

#### Highlights

- You can draft with friends and then play each other.

#### New

- Attack and block buttons tell you what's missing.

#### Fixed

- A site update no longer ends the game at a private table.

#### More fixed

- Exiling your hand to **Herigast, Erupting Nullkite** no longer freezes the game.
```

- **Big** lines lead the day as Highlights: a new way to play, or something players could never do
  before. At most three, and only New lines, because a Fixed line describes a fault.
- **Normal** lines follow under New and Fixed: what most players may meet.
- **Small** lines are stored under `More new` and `More fixed`, and both surfaces fold them behind
  "Show more": single cards, rare cases, details of a larger feature. A day with only small lines
  shows them at once.

`arrange` enforces this in code. A fourth highlight, a big Fixed line and a missing or unknown size
become normal and never fail a draft. Days from before the sizes have only New and Fixed and show
whole. Highlights replaced the headline: the model writes none, and a day published with one keeps it.

A later deployment of the day keeps the published lines, their order and their sizes, and puts new
lines after them. A new highlight never pushes out a published one: when three are taken, it becomes
normal. Use `correct` below to choose differently.

## Two steps

One request that judged every change and wrote every line gave notes that read like the checks it had
to pass. So `model_candidate` asks twice:

1. **Facts** (`facts.md`). The model reads descriptions and diffs, in batches of `FACT_BATCH`, and says for each
   change who notices it and what they meet. One batch for a hundred changes returned their titles.
2. **Lines** (`write.md`). The model sees the facts, the lines already published today and the examples,
   and nothing else. It returns lines and `left_out`: changes not worth a line, each with a reason, which
   become internal. A contributor's change cannot be left out.

Code does what needs no taste: it keeps published lines, restores card marks that a line lost, and
checks sources, credits and faults nobody saw.

## Teaching the writer

The notes once turned dry because every bad line had become a rule: a word limit, a fixed "place: fault"
shape, banned phrases. The model obeyed them all and stopped writing for a reader. What works:

- **Show, don't rule.** Teach voice, length and detail with examples in `taste.json`. Add a sentence to `write.md` only
  for what an example cannot show, such as who the reader is. When examples teach something, delete its rule.
- **Show the real input.** A `rewrite` turns one of our lines into a better one. A `fact` turns a full fact into a line,
  and it is what stopped the model from copying every number and step. The `reason` says what to take from the pair.
- **Examples teach what you did not mean too.** The model copies their habits: when most of them said "now", so did
  every line. Read them as a set, and vary openings, sizes and kinds of change.
- **Fix the step that failed.** A vague or wrong line usually has a poor fact, so look there first. A clumsy line with
  a good fact needs an example.
- **Keep checks for truth.** Code may refuse a line for its sources, credits or claims, never for its style: the
  retry then writes to satisfy the check.
- **Judge several whole days.** Wording differs between runs, so one good line proves little. Preview a small, a
  normal and a very large day, take examples from other days than the ones you judge, and let a person who plays decide.

To see what a change does to a published day, run this with `OPEN_ROUTER_API_KEY` set. It publishes nothing
and collects the evidence once per folder; each run lands in its own `run-<n>`:

```sh
python3 tools/release/release_notes.py preview --tag deploy-<run id> --output <folder>
```

### To do: short highlights

The writer still packs several features into one highlight. On 31 December 2026 all three were paragraphs, and the
maintainer replaced them by hand. A highlight should be one quick line about one thing:

- Before: "On a landscape phone, tapping a card opens it and the action it offers, and you tap that action to play the
  spell or use the ability. You can pinch or double-tap to zoom the battlefield, and touch devices get zone tabs to
  inspect either player's zones."
- After: "Pinch to zoom the battlefield on phones and tablets."

Teach this with examples of `big` lines in `taste.json`, preview it on several large days, then delete this section.

## One fix, one line

- `mark_same_fix` gives changes that link the same issue one `same_fix`, across Forge Web and Leyline.
  It reads `Closes`, `Fixes`, `Resolves`, `Refs` and `Part of`, not a bare mention. The model writes one
  line for them and cites them all. This is guidance, not a check, because a broad issue can hold
  changes with different results.
- Most changes link nothing, so the prompt also asks the model to merge lines that describe one fix.
- The model sees the lines of the last seven days (`published_lines`) and must not tell them again.

A draft with a line without a group is refused, and the error names the line
(`validate_style`, `validate_candidate`). Earlier lines of the day that already have a group are
kept word for word unless a newer change made them outdated; lines from before the groups are
rewritten. Card names are checked with Scryfall: a name it does not know, or every new name when
it does not answer, is published as plain text. What's new and the changelog page show the names in
bold, with our card preview for the ones our card index has.

Both surfaces show an inline `by @username` credit linked to GitHub. The publisher takes the
authors of the cited Forge Web and Leyline pull requests from GitHub, never the model. It excludes
the maintainer and bots, lists each contributor once per line, and carries the credit when the day
is regenerated.

If a maintainer pull request carries an outside contribution instead of merging the original,
end its body with a blank line followed by `Contributor-PR: delebedev/forge-web#123`
(or `delebedev/leyline#123`). Use one unindented line per original pull request whose work is
included, with no other text in that last paragraph. Ordinary references and code examples
are not credits. An unreadable original logs a warning and does not block publication.

For the Forge Web #680 backfill, deploy the frontend that renders credits before manually publishing
notes. The first notes run with player changes backfills the December 25 fix automatically; an
internal-only run does not. If the credit is still absent, run **Daily release notes** on `main` in
**publish** mode for `51840669411` (the latest published December 25 snapshot). Confirm that
both What's new and the December 25 changelog line link `@frshbeetz` afterwards.

## What was never live

Players know only the release before. Before the model sees the changes, `mark_unreleased` settles
what a rule can decide, as internal:

- a Leyline change that touches only files outside the web build (`NOT_ON_WEB`), or whose title
  starts with `Copilot:` or `fix(copilot):`. A copilot change in shared code needs such a title;
- a change and its exact revert, or a revert and its reland, both first deployed now;
- a change that an earlier entry of the day left out as internal, or whose line was taken back.

A change whose description mentions another change first deployed with it gets `same_release`. The
model must then answer whether players had the fault (`fault_was_live`), and a **Fixed** line without
a yes is refused. So a fix names the pull request that brought the fault. When it does not, and for a
Leyline fault that the web client never showed, only the model's own reading stands in the way.

## Drafting

Every source needs a player, internal or uncertain classification. Public bullets
may cite only player sources. Validation checks accounting, source references and
retention of published notes. It does not prove factual correctness. Surrounding
whitespace in generated text is stripped; any other text failure names the field
and rule (for example `bullet 3 text contains a newline`), and a failed draft
reports the error of each attempt in the action log, followed by the rejected
draft: each attempt's error and the last candidate the model returned. Descriptions
and diff excerpts are bounded and truncation is marked. Public release attachments
contain only deployment/checkpoint metadata, source IDs and their `announced_in` and `same_release`
links, contributor usernames used in the published lines, carried public text, and the validated
public candidate. Source descriptions,
diffs, internal explanations, model responses, usage and retries remain temporary
runner files and are not uploaded; only a failed draft's errors and candidate reach the log.

Publication validates the feed on the VPS, preserves the previous bytes, replaces
it atomically and verifies the public checksum. Only then is the GitHub release
published. If generation or validation fails, the current feed stays live and the
notes action fails visibly. The application deployment remains successful.
The server refuses a feed over 65,536 bytes, so the feed holds the newest whole days that
fit; the action log names the days left out. The changelog page keeps them.

`https://forgeweb.app/changelog` shows every day. After the feed and the GitHub release are
published, the same job renders the whole history from the releases and `tools/release/notes/history.md` to
`changelog-entries.html`, checks that no day on the public page is missing from it, sends it
with `changelog SHA256`, and checks that the public page carries it. The web server adds the
file to the built page ([seo.md](seo.md#changelog)). A failure there fails the action but leaves
the feed, the release and the current page as they are; the next run with player changes
rebuilds the whole page, or rerun the job. An internal-only day does not create an empty public entry. Retries of already-generated snapshots
reuse stored copy without a model call.

## Correcting a published entry

To take published lines back, find the day's latest published run. Up to the run in
`REWRITTEN_THROUGH`, edit the day in `history.md`. After it, name each line word for word, with its
card marks, then publish the run again, which needs no model and shows the result at once:

```sh
python3 tools/release/release_notes.py retract --tag deploy-<run id> --line 'The untrue line' --output <folder>
gh workflow run release-notes.yml -R delebedev/forge-web -f mode=publish -f run_id=<run id>
```

This corrects the release body and its attached `manifest.json` and `draft.json`, and later entries
of the day leave the lines out. Only a day's latest run can be corrected this way,
an unpublished draft included: its rerun would bring the lines back. Do not edit only the body: a rerun restores the
text from `draft.json`. Do not delete the release either: a missing day stops the page from updating.
`history.md` holds every day through 24 December 2026, rewritten once in the current style. It
replaces the bodies of the releases up to the run in `REWRITTEN_THROUGH`, which keep their first
text on GitHub. Rerunning one of those runs therefore cannot bring the old text back.

To reword, move or resize one published line, use `correct` in the same way, under the same rules:

```sh
python3 tools/release/release_notes.py correct --tag deploy-<run id> --line 'The published line' \
  --text 'Better words' --size big --position 1 --output <folder>
gh workflow run release-notes.yml -R delebedev/forge-web -f mode=publish -f run_id=<run id>
```

Give any of `--text`, `--size` (`big`, `normal`, `small`) and `--position`, which counts from 1 under
the line's heading after a new size. Later entries of the day keep the correction. Add `--reason 'Why
it reads better'` to a `--text` to save the pair in `taste.json`; the writer learns from it once that change is merged.

## Feedback afterward

**Like**, **dislike** and **BS** are feedback to an agent after publication, never
CI inputs or gates. Record useful preferences and factual corrections in
`tools/release/notes/taste.json` through ordinary code changes. For example:

```sh
python3 tools/release/release_notes.py feedback dislike --text 'Rejected wording' --reason 'Why it misses'
```

The writing step reads those examples on future deployments. Keep only examples that
teach distinct preferences ([how to teach the writer](#teaching-the-writer)). Stylistic feedback guides wording. Factual corrections
constrain claims.

## Recovery

Rerun **Daily release notes** on `main`, mode **publish**, with the successful
deployment run ID. Already-generated snapshots reuse their stored copy, including
when retrying after a publisher failure. An older snapshot cannot replace a newer
published snapshot for that day. Deployment checkpoint artifacts are retained for
90 days; each draft manifest also retains the deployment metadata. Historical Markdown
and the initial September 30 production checkpoint remain bootstrap inputs.

Reasoning tokens count against the request's `max_tokens`, so the request allows
128,000 output tokens, several times what a large day's draft has used. A reply that
spends the budget reasoning fails as `Empty reply (finish_reason length)`.

A draft that fails with `HTTP Error 402: Payment Required` means OpenRouter refused
the request for lack of funds: the account or key cannot cover the 128,000 output tokens
it reserves. The printed reason follows the status.

To publish without the model, work in a checkout of `main` with submodules. The failed
run keeps no files, so collect the changes again:

```sh
gh run download <run id> -R delebedev/forge-web --name deployed-release --dir notes
PYTHONPATH=tools/release python3 -c '
import json, release_notes as n
n.write_json(n.Path("notes/full.json"), n.collect(json.load(open("notes/deployment.json"))))'
```

Write `notes/candidate.json` by hand, with one `coverage` row for every change ID in
`full.json`, and each bullet citing its sources:

```json
{
  "headline": "",
  "bullets": [{ "group": "Fixed", "size": "normal", "text": "", "sources": [""] }],
  "coverage": [{ "id": "", "audience": "player", "fact": "", "reason": "" }]
}
```

A change marked `internal` in `full.json` needs a row too, with audience `internal`. The row of a
change with `same_release` also needs `"fault_was_live"`: `"yes"`, `"no"` or `"none"`. A Fixed line
may rest on it only with a `"yes"`.

Then validate it and write the two public files. Attach these, never `full.json`, which
holds source descriptions and diffs:

```sh
PYTHONPATH=tools/release python3 -c '
import json, release_notes as n
full, candidate = (json.load(open(f"notes/{name}.json")) for name in ("full", "candidate"))
n.arrange(candidate, full)
n.validate_candidate(candidate, full)
n.validate_style(candidate, full)
n.check_card_marks(candidate, full)
manifest, draft = n.publication_snapshot(full, candidate)
n.write_json(n.Path("notes/manifest.json"), manifest)
n.write_json(n.Path("notes/draft.json"), draft)
print(n.entry(full["day"], candidate, manifest["changes"]))'
```

Tag the deployed frontend commit `deploy-<run id>`, create a draft release on that tag, titled with the
day (`2026-12-25`; `retract` finds the day's runs by it), with
the printed entry as its body and `manifest.json` and `draft.json` attached, then rerun in
**publish** mode: the workflow reuses it.

The OpenRouter repository secret is `OPEN_ROUTER_API_KEY`. The publisher uses the
`production-release` environment's restricted static SSH key and pinned host key,
with the narrow commands `notes OLD_SHA256 NEW_SHA256` and `changelog SHA256`. Mode **verify** republishes
current public bytes unchanged to check the key and checksum without a model call.
