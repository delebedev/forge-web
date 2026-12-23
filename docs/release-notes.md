# Daily release notes

Every successful **Publish Forge Web** deployment automatically triggers
**Daily release notes**. It inventories the shipped Forge Web and Leyline changes,
generates one entry with DeepSeek V4.1 Flash (`deepseek/deepseek-v4.1-flash`, medium
reasoning effort), validates it and publishes it to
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

Every source needs a player, internal or uncertain classification. Public bullets
may cite only player sources. Validation checks accounting, source references and
retention of published notes. It does not prove factual correctness. Surrounding
whitespace in generated text is stripped; any other text failure names the field
and rule (for example `bullet 3 text contains a newline`), and a failed draft
reports the error of each attempt in the action log, followed by the rejected
draft: each attempt's error and the last candidate the model returned. Descriptions
and diff excerpts are bounded and truncation is marked. Public release attachments
contain only deployment/checkpoint metadata, source IDs and their `announced_in` links, carried public text, and the validated public candidate. Source descriptions,
diffs, internal explanations, model responses, usage and retries remain temporary
runner files and are not uploaded; only a failed draft's errors and candidate reach the log.

Publication validates the feed on the VPS, preserves the previous bytes, replaces
it atomically and verifies the public checksum. Only then is the GitHub release
published. If generation or validation fails, the current feed stays live and the
notes action fails visibly. The application deployment remains successful.
The server refuses a feed over 65,536 bytes, so the feed holds the newest whole days that
fit; the action log names the days left out. Their full text stays in their GitHub releases,
or in `tools/release/notes/history.md` for days before the first release.
An internal-only day does not create an empty public entry. Retries of already-generated snapshots
reuse stored copy without a model call.

## Feedback afterward

**Like**, **dislike** and **BS** are feedback to an agent after publication, never
CI inputs or gates. Record useful preferences and factual corrections in
`tools/release/notes/taste.json` through ordinary code changes. For example:

```sh
python3 tools/release/release_notes.py feedback dislike --text 'Rejected wording' --reason 'Why it misses'
```

The prompt uses those examples on future deployments. Keep only examples that
teach distinct preferences. Stylistic feedback guides wording. Factual corrections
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
it reserves. The printed reason follows the status. To publish without the model, tag the
deployed frontend commit `deploy-<run id>`, create a draft release on that tag with the entry
as its body and `manifest.json` and `draft.json` attached, then rerun in **publish** mode: the
workflow reuses it. The published entry is built from `draft.json`, so write the same text there.

The OpenRouter repository secret is `OPEN_ROUTER_API_KEY`. The publisher uses the
`production-release` environment's restricted static SSH key and pinned host key,
with the narrow command `notes OLD_SHA256 NEW_SHA256`. Mode **verify** republishes
current public bytes unchanged to check the key and checksum without a model call.
