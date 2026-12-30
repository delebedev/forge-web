#!/usr/bin/env python3
"""Deployment evidence, a release-note draft, and one public entry per day."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta
import hashlib
from html import escape
from itertools import groupby
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / 'tools/release/notes'
REPO = 'delebedev/forge-web'
MODEL = 'deepseek/deepseek-v4.1-flash'
SHA = re.compile(r'[0-9a-f]{40}\Z')
REMOVED = 'Removed deployed change: '
TAG = re.compile(r'deploy-[0-9]+\Z')
REASONING_EFFORT = 'medium'
MAX_TOKENS = 128000
# Seconds per OpenRouter request; a medium-effort draft takes about 60.
REQUEST_TIMEOUT = 300
# Seconds before the one repeat of a failed GitHub read.
READ_RETRY_PAUSE = 5
ERROR_MESSAGE_LIMIT = 500
GROUPS = ('New', 'Fixed')
SIZES = ('big', 'normal', 'small')
MAX_HIGHLIGHTS = 3
# The headings of an entry, in order, and the group and size of the lines under each. The page
# folds the two `More` lists. An entry from before the sizes has only New and Fixed.
SECTIONS = {'Highlights': ('New', 'big'), 'New': ('New', 'normal'), 'Fixed': ('Fixed', 'normal'),
            'More new': ('New', 'small'), 'More fixed': ('Fixed', 'small')}
# Days of published lines the model sees, so that it does not tell a fix again.
REPEAT_DAYS = 7
CARD_MARK = re.compile(r'\*\*(.+?)\*\*')
GITHUB_LOGIN = r'[A-Za-z0-9-]{1,39}'
CREDIT_LINK = re.compile(rf'\[@({GITHUB_LOGIN})\]\(https://github\.com/\1\)')
MAINTAINER = 'delebedev'
CONTRIBUTOR_PR = re.compile(r'Contributor-PR: (delebedev/(?:forge-web|leyline))#([1-9][0-9]*)[ \t]*')
CODE_FENCE = re.compile(r'^ {0,3}(`{3,}|~{3,})(.*)$', re.M)
# history.md holds the rewritten text of every day up to this deployment run. It replaces
# those releases' own bodies, so rerunning an old notes job cannot bring the old text back.
REWRITTEN_THROUGH = 51634030960


def run(*args, cwd=ROOT):
    return subprocess.check_output(args, cwd=cwd, text=True).strip()


def gh(*args):
    return run('gh', *args, '--repo', REPO)


def api(path):
    """One GitHub read, tried once more on failure. Writes go through run() and are never repeated."""
    try:
        reply = subprocess.run(['gh', 'api', path], cwd=ROOT, text=True, check=True, capture_output=True)
    except subprocess.CalledProcessError as error:
        # A missing object is an answer, not a transient failure.
        if 'HTTP 404' in error.stderr:
            sys.stderr.write(error.stderr)
            raise
        time.sleep(READ_RETRY_PAUSE)
        return json.loads(run('gh', 'api', path))
    return json.loads(reply.stdout)


def write_json(path, value):
    path.write_text(json.dumps(value, indent=2) + '\n')


def releases():
    pages = json.loads(run('gh', 'api', '--paginate', '--slurp', f'repos/{REPO}/releases'))
    return [r for page in pages for r in page if TAG.fullmatch(r['tag_name'])]


def asset(tag, name):
    if not TAG.fullmatch(tag):
        raise ValueError('Invalid deployment tag')
    with tempfile.TemporaryDirectory() as directory:
        gh('release', 'download', tag, '--pattern', name, '--dir', directory)
        return json.loads((Path(directory) / name).read_text())


def pin(revision, path='leyline'):
    return run('git', 'rev-parse', f'{revision}:{path}')


def present(repo, sha):
    if not SHA.fullmatch(sha):
        raise ValueError('Invalid source SHA')
    if subprocess.run(['git', 'cat-file', '-e', f'{sha}^{{commit}}'], cwd=repo, capture_output=True).returncode:
        run('git', 'fetch', '--no-tags', 'origin', sha, cwd=repo)


def outside_author(pr):
    user = pr.get('user') or {}
    login = user.get('login') or ''
    if user.get('type') == 'User' and re.fullmatch(GITHUB_LOGIN, login) and login.lower() != MAINTAINER:
        return login


def credit_trailers(body):
    """Only a final paragraph of unindented trailers, outside any Markdown fence."""
    blocks = re.split(r'\n(?:[ \t]*\n)+', body.replace('\r\n', '\n').rstrip())
    matches = [CONTRIBUTOR_PR.fullmatch(line) for line in blocks[-1].splitlines()]
    if not matches or not all(matches):
        return body, ()
    description = '\n\n'.join(blocks[:-1])
    fence = ''
    for marker, suffix in CODE_FENCE.findall(description):
        if not fence:
            fence = marker
        elif marker.startswith(fence) and not suffix.strip():
            fence = ''
    if fence:
        return body, ()
    return description, dict.fromkeys(m.groups() for m in matches)


def lookup_contributor(repo, number):
    try:
        return outside_author(api(f'repos/{repo}/pulls/{number}'))
    except (subprocess.CalledProcessError, json.JSONDecodeError):
        print(f'Warning: could not read contributor credit from {repo}#{number}; skipping it', file=sys.stderr)


def pull_metadata(pr):
    body = pr.get('body') or ''
    if author := outside_author(pr):
        return body, [author]
    if ((pr.get('user') or {}).get('login') or '').lower() == MAINTAINER:
        # A maintainer integration may carry an outside PR without merging it directly.
        body, originals = credit_trailers(body)
        return body, list(filter(None, (lookup_contributor(repo, number) for repo, number in originals)))
    return body, []


def changes(repo, before, after, label):
    if before == after:
        return []
    for sha in (before, after):
        present(repo, sha)
    if run('git', 'rev-parse', '--is-shallow-repository', cwd=repo) == 'true':
        run('git', 'fetch', '--no-tags', '--unshallow', 'origin', before, after, cwd=repo)
    if subprocess.run(['git', 'merge-base', before, after], cwd=repo, capture_output=True).returncode:
        raise ValueError('Source histories have no common baseline')
    # First-parent history lists each landed change once; a merged pull request
    # contributes its merge commit, not every commit from its branch.
    rows = run('git', 'log', '--first-parent', '--left-right', '--cherry-pick', '--reverse',
               '--format=%m%H%x09%s', f'{before}...{after}', cwd=repo)
    result = []
    for row in rows.splitlines():
        marked_sha, title = row.split('\t', 1)
        removed, sha = marked_sha[0] == '<', marked_sha[1:]
        def show(*direction):
            return run('git', 'show', '--format=', '--no-color', '--no-ext-diff', '--no-renames', '--diff-merges=first-parent',
                       *direction, sha, cwd=repo)
        diff = show(*(['-R'] if removed else []))
        match = re.search(r'\(#(\d+)\)$', title) or re.match(r'Merge pull request #(\d+) ', title)
        pr = {}
        if match:
            owner = 'delebedev/leyline' if label == 'leyline' else REPO
            pr = api(f'repos/{owner}/pulls/{match[1]}')
            if title.startswith('Merge pull request') and pr.get('title'):
                title = f"{pr['title']} (#{match[1]})"
        description, authors = pull_metadata(pr) if not removed else (pr.get('body') or '', [])
        result.append({'id': f'{label}:{sha[:8]}', 'title': (REMOVED if removed else '') + title,
                       'removed': removed, 'revision': sha,
                       'pr': pr.get('html_url'), 'description': description,
                       'files': run('git', 'diff-tree', '--no-commit-id', '--name-only', '-r',
                                    '--diff-merges=first-parent', sha, cwd=repo).splitlines(),
                       'diff': diff[:24000], 'diff_truncated': len(diff) > 24000})
        if not removed:
            result[-1].update(patch=patch_id(show('--no-prefix')), undoes=patch_id(show('--no-prefix', '-R')))
            if authors:
                result[-1]['contributors'] = authors
    return result


def contains(repo, tip, revision):
    result = subprocess.run(['git', 'merge-base', '--is-ancestor', revision, tip], cwd=repo, capture_output=True)
    if result.returncode > 1:
        raise ValueError(f'Cannot compare {revision} with {tip}')
    return result.returncode == 0


def new_changes(repo, label, before, after):
    # A change already reachable from a baseline tip reached players then, whichever
    # side carries it now; a removal still reachable from a deployed tip still ships.
    found = [item for old, new in zip(before, after) for item in changes(repo, old, new, label)]
    for tip in set(before + after) if found else ():
        present(repo, tip)
    items, seen = [], set()
    for item in found:
        tips = after if item['removed'] else before
        if item['id'] not in seen and not any(contains(repo, tip, item['revision']) for tip in tips):
            seen.add(item['id'])
            items.append(item)
    return items


# Leyline files that never reach a Web player. The rest counts as shipped, a new folder included.
NOT_ON_WEB = re.compile(r'(app|native|conformance|data|docs|tools|just|\.github|\.githooks)/|[^/]+\.md\Z|justfile\Z'
                        r'|(engine|domain)/src/(?!main/)|engine/src/main/kotlin/leyline/copilot/')
# The copilot plays for the person at an Arena seat; Web's AI opponents are Forge's own. Its changes can touch shared files.
COPILOT_TITLE = re.compile(r'copilot:|\w+\(copilot\)!?:', re.I)
MENTION = re.compile(r'(?:([\w.-]+/[\w.-]+)#|https://github\.com/([\w.-]+/[\w.-]+)/(?:pull|issues)/|(?<![\w/&])#)(\d+)\b')

# The issues a description says its change belongs to. A bare mention does not count: a fix names the change that broke it.
ISSUE_LINK = re.compile(rf'\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?|refs?|part of):?((?:(?:\s|,|and\b)+(?:{MENTION.pattern}))+)', re.I)


def mark_same_fix(items):
    """Give changes that link the same issue, in either repository, one `same_fix`, and put them side by side."""
    groups = []
    for item in items:
        own = 'delebedev/leyline' if item['id'].startswith('leyline:') else REPO
        links = {f'{owner or linked or own}#{number}'.lower() for text in ISSUE_LINK.findall(re.sub(r'<!--.*?-->', '', item.get('description') or '', flags=re.S))
                 for owner, linked, number in MENTION.findall(text[0])} if 'internal' not in item else set()
        members = [item]
        for group in [group for group in groups if group[0] & links]:
            groups.remove(group)
            links, members = links | group[0], group[1] + members
        groups.append((links, members))
    for links, members in groups:
        if len(members) > 1:
            for item in members:
                item['same_fix'] = min(links)
    return [item for _, members in groups for item in members]


def patch_id(diff):
    """The same for two diffs that change the same lines. Empty for one without text, such as a changed mode."""
    return subprocess.run(['git', 'patch-id', '--stable'], input=diff + '\n', text=True, check=True,
                          capture_output=True).stdout.split(' ')[0]


def off_web(item):
    """Why a Leyline change cannot reach a Web player, or None."""
    if COPILOT_TITLE.match(item.get('title', '').removeprefix(REMOVED)):
        return 'Changes the copilot, which Forge Web does not have.'
    if item.get('files') and all(map(NOT_ON_WEB.match, item['files'])):
        return 'Changes only files that Forge Web does not ship.'


def mark_unreleased(items, settled=(), seen=()):
    """Mark what players cannot have seen: `internal` where a rule decides it, `same_release` where the model has to.

    `items` are the changes first deployed now. An earlier entry of the day left out `settled` and was unsure of `seen`."""
    for item in settled:
        item['internal'] = "Left out of, or taken back from, this day's earlier entry."
    for item in [*items, *seen]:
        reason = off_web(item) if item['id'].startswith('leyline:') else None
        if reason:
            item['internal'] = reason
    standing = {}
    for item in items:
        label = item['id'].split(':')[0]
        before = standing.pop((label, item['undoes']), None) if item.get('undoes') else None
        if before:
            item['internal'] = before['internal'] = 'Cancels out with another change of this deployment.'
        elif item.get('patch'):
            standing[label, item['patch']] = item
    pulls = {item['pr']: position for position, item in enumerate(items) if item.get('pr')}
    for position, item in enumerate(items):
        # A pin names the changes it brings in; that says nothing about when their faults began.
        if not item.get('pr') or 'internal' in item or item.get('files') == ['leyline']:
            continue
        own = item['pr'].split('/')[-4:-2]
        named = []
        for owner, linked, number in MENTION.findall(item.get('description') or ''):
            repo = owner or linked or '/'.join(own)
            other = pulls.get(f'https://github.com/{repo}/pull/{number}')
            # In one repository only an earlier change can hold the fault that this one fixes.
            if other is None or other == position or (repo.split('/') == own and other > position):
                continue
            if items[other]['id'] not in named:
                named.append(items[other]['id'])
        if named:
            item['same_release'] = named


def parse_entry(block):
    """(day, headline, [(group, text)]) of one dated entry. Entries from before the groups have None."""
    day, headline, group, lines = None, '', None, []
    for line in filter(None, map(str.strip, block.splitlines())):
        if line.startswith('## '):
            day = line[3:]
        elif line.startswith('### '):
            headline = line[4:]
        elif line.startswith('#### '):
            group = line[5:]
        elif line.startswith(('- ', '* ')):
            lines.append((group, line[2:]))
        else:
            raise ValueError(f'Unsupported changelog line: {line}')
    return day, headline, lines


def history():
    """{day: entry} from history.md."""
    blocks = re.split(r'(?=^## )', (DATA / 'history.md').read_text(encoding='utf-8'), flags=re.M)
    return {parse_entry(block)[0]: block for block in blocks if block.strip()}


def published_entry(day, run_id, body):
    """The text players see for a published run: its rewritten entry when there is one."""
    return history().get(day, body) if run_id <= REWRITTEN_THROUGH else body


def split_credit(text):
    """Separate script-authored attribution from the bullet's editorial text."""
    plain, separator, suffix = text.rpartition(' by ')
    links = [CREDIT_LINK.fullmatch(link) for link in suffix.split(', ')] if separator else []
    return (plain, [link[1] for link in links]) if links and all(links) else (text, [])


def credit_text(authors):
    unique = {}
    for name in authors:
        if re.fullmatch(GITHUB_LOGIN, name):
            unique.setdefault(name.lower(), name)
    return ' by ' + ', '.join(f'[@{name}](https://github.com/{name})' for name in unique.values()) if unique else ''


def backfill_credit(day, block):
    if day != '2026-12-25':
        return block
    # The published bullet cites web:2d8433aa (Forge Web #680), before snapshots stored credits.
    line = re.search(r'^- Draft deck builder: overlapping cards moved under the pointer$', block, re.M)
    if line and (author := lookup_contributor(REPO, 680)):
        return block[:line.end()] + credit_text([author]) + block[line.end():]
    return block


def collect(deployment, base=None, whole_day=False):
    """The evidence for one deployment. `whole_day` ignores the day's earlier entries, as if it had one release."""
    # Python 3.8 runners use the system timezone database.
    previous_timezone = os.environ.get('TZ')
    try:
        os.environ['TZ'] = 'Europe/London'
        time.tzset()
        day = datetime.fromisoformat(deployment['deployed_at'].replace('Z', '+00:00')).astimezone().date().isoformat()
    finally:
        if previous_timezone is None:
            os.environ.pop('TZ', None)
        else:
            os.environ['TZ'] = previous_timezone
        time.tzset()
    bootstrap = json.loads((DATA / 'bootstrap.json').read_text())
    published = [r for r in releases() if not r['draft']]
    previous = []
    same_day = []
    told = {other: (0, block) for other, block in history().items()}
    for release in published:
        manifest = asset(release['tag_name'], 'manifest.json')
        if manifest['day'] < day:
            previous.append(manifest)
            body = published_entry(manifest['day'], manifest['run_id'], release['body'])
            told[manifest['day']] = max(told.get(manifest['day'], (0, '')), (manifest['run_id'], body))
        elif manifest['day'] == day and not whole_day:
            body = published_entry(day, manifest['run_id'], release['body'])
            same_day.append((manifest['run_id'], body, release['tag_name'], manifest))
    baseline = max(previous, key=lambda m: (m['day'], m['run_id'])) if previous else bootstrap
    if base:
        baseline = base if isinstance(base, dict) else {'frontend': base, 'backend': base, 'day': '0001-01-01'}
    if baseline['day'] > day:
        raise ValueError('Deployment predates notes checkpoint; supply an explicit baseline')
    # The frontend and backend ship separately: a frontend-only release leaves the
    # backend behind, so each side is diffed from its own baseline. The browser runtime
    # ships in the frontend bundle, so the Leyline pin of each side counts as well.
    sides = ('frontend', 'backend')
    items = new_changes(ROOT, 'web', [baseline[side] for side in sides], [deployment[side] for side in sides])
    items += new_changes(ROOT / 'leyline', 'leyline', [pin(baseline[side]) for side in sides],
                         [pin(deployment[side]) for side in sides])
    latest = max(same_day, key=lambda entry: entry[0]) if same_day else None
    _, carried_headline, carried = parse_entry(backfill_credit(day, latest[1])) if latest else (day, '', [])
    carried = [(*SECTIONS.get(section, (section, 'normal')), *split_credit(text)) for section, text in carried]
    known, settled = set(), set()
    if latest:
        candidate = asset(latest[2], 'draft.json')['candidate']
        announced = announcements(latest[3], candidate, [(group, text) for group, _, text, _ in carried])
        for item in items:
            if item['id'] in announced:
                item['announced_in'] = announced[item['id']]
        known = {item['id'] for item in latest[3]['changes']}
        named = {item['id']: item['same_release'] for item in latest[3]['changes'] if item.get('same_release')}
        for item in items:
            if item['id'] in named and not item.get('announced_in'):
                item['same_release'] = named[item['id']]
        # A player change that no published line announces was taken back by editing the release body.
        settled = {row['id'] for row in candidate['coverage'] if row['audience'] != 'uncertain'} - set(announced)
    mark_unreleased([item for item in items if item['id'] not in known], [item for item in items if item['id'] in settled],
                    [item for item in items if item['id'] in known - settled and not item.get('announced_in')])
    for item in items:
        item.pop('patch', None), item.pop('undoes', None)
    items = mark_same_fix(items)
    for index, (group, size, text, authors) in enumerate(carried):
        # A line without a group predates the current style and has to be rewritten.
        items.append({'id': f'carried:{index}', 'title': text, **({'group': group, 'size': size} if group else {'rewrite': True}),
                      'evidence': 'Previously published public entry for this day'})
        if authors:
            items[-1]['contributors'] = authors
    since = (date.fromisoformat(day) - timedelta(days=REPEAT_DAYS)).isoformat()
    published_lines = {other: [split_credit(text)[0] for _, text in parse_entry(block)[2]]
                       for other, (_, block) in sorted(told.items(), reverse=True) if since <= other < day}
    baseline = {key: baseline[key] for key in ('day', 'frontend', 'backend', 'run_id', 'deployed_at', 'kind') if key in baseline}
    return {'schema': 1, 'day': day, **deployment, 'baseline': baseline,
            'changes': items, 'published_lines': published_lines,
            'carried_headline': carried_headline}


def announcements(manifest, candidate, carried):
    """Map each change an earlier same-day entry cited to the carried IDs of its bullets.

    Today's inventory lists those changes again; the carried bullets already announce
    them, so they need no second bullet. A citation of an earlier carried ID resolves
    through that entry's own announcements, so the mapping survives any number of
    same-day deployments."""
    inherited = {}
    for item in manifest['changes']:
        for carried_id in item.get('announced_in', []):
            inherited.setdefault(carried_id, []).append(item['id'])
    result = {}
    for bullet, sources in bullet_sources(candidate['bullets'], manifest['changes']):
        line = (bullet.get('group'), bullet['text'].strip())
        if line in carried:
            targets = [f'carried:{carried.index(line)}']
        elif manifest['run_id'] <= REWRITTEN_THROUGH:
            # history.md reworded this entry, so any of its lines may be the one.
            targets = [f'carried:{index}' for index in range(len(carried))]
        else:
            continue
        for source in sources:
            for change in inherited.get(source, []) if source.startswith('carried:') else [source]:
                known = result.setdefault(change, [])
                known += [target for target in targets if target not in known]
    return result


CANDIDATE_FIELDS = {'headline', 'bullets', 'coverage'}


def validate_candidate(candidate, manifest):
    """Refuse a wrong draft, naming every problem at once: a draft has one retry."""
    if set(candidate) != CANDIDATE_FIELDS:
        raise ValueError(f'Unexpected candidate fields: missing {sorted(CANDIDATE_FIELDS - set(candidate))}, '
                         f'extra {sorted(set(candidate) - CANDIDATE_FIELDS)}')
    problems = []
    def text(value, field, optional=False, limit=TEXT_LIMIT):
        if not isinstance(value, str):
            problem = 'is not a string'
        elif not value.strip():
            if optional:
                return
            problem = 'is empty'
        elif '\n' in value:
            problem = 'contains a newline'
        elif len(value) > limit:
            problem = f'is {len(value)} characters, over the {limit} limit'
        else:
            return
        problems.append(f'{field} {problem}')
    text(candidate['headline'], 'headline', optional=True)
    ids = {item['id'] for item in manifest['changes']}
    coverage = candidate['coverage']
    if len(coverage) != len(ids) or {row['id'] for row in coverage} != ids:
        raise ValueError(f'Coverage must have exactly one row per ID: {sorted(ids)}')
    audiences = {}
    for row in coverage:
        if row['audience'] not in ('player', 'internal', 'uncertain'):
            problems.append(f"coverage {row['id']} has an invalid audience")
        text(row['fact'], f"coverage {row['id']} fact", limit=FACT_LIMIT); text(row['reason'], f"coverage {row['id']} reason", limit=FACT_LIMIT)
        audiences[row['id']] = row['audience']
    for number, bullet in enumerate(candidate['bullets'], 1):
        text(bullet['text'], f'bullet {number} text')
        if bullet.get('group') not in GROUPS:
            problems.append(f'bullet {number} "{bullet["text"]}" has no group; use {" or ".join(GROUPS)}')
        elif (bullet['group'], bullet.get('size', 'normal')) not in SECTIONS.values():
            problems.append(f'bullet {number} "{bullet["text"]}" cannot be {bullet["group"]} and {bullet["size"]}; only a New line can be big')
    if sum(bullet.get('size') == 'big' for bullet in candidate['bullets']) > MAX_HIGHLIGHTS:
        problems.append(f'More than {MAX_HIGHLIGHTS} highlights')
    if any(not isinstance(bullet['text'], str) for bullet in candidate['bullets']):
        raise ValueError('; '.join(problems))
    covered = set()
    for bullet, sources in bullet_sources(candidate['bullets'], manifest['changes']):
        if not bullet['sources'] or any(audiences.get(source) != 'player' for source in sources):
            problems.append(f'Bullet cites an internal, uncertain or absent source: {bullet}')
        covered.update(sources)
    carried = {i for i in ids if i.startswith('carried:')}
    if not carried <= covered:
        problems.append(f'Public bullets must retain earlier published changes and cite these missing carried IDs: {sorted(carried - covered)}')
    # A player change is announced by a bullet that cites it, or by the carried
    # bullets of an earlier entry for this day (its announced_in IDs, retained above).
    announced = {item['id'] for item in manifest['changes'] if item.get('announced_in')}
    unannounced = sorted(i for i, audience in audiences.items()
                         if audience == 'player' and i not in carried | covered | announced)
    if unannounced:
        problems.append(f'Every player change needs a public bullet that cites it; uncited player IDs: {unannounced}')
    if problems:
        raise ValueError('; '.join(problems))


def validate_style(candidate, manifest):
    """Refuse needless rewording, credits and fixes nobody needed, naming every such line at once: a draft has one retry.

    How a line reads is left to the examples in taste.json."""
    carried = {item['id']: item for item in manifest['changes'] if item['id'].startswith('carried:')}
    settled = {(item['group'], item['title']) for item in carried.values() if item.get('group')}
    # Changes an earlier deployment today announced are listed again, but they are not news.
    newer = {item['id'] for item in manifest['changes'] if item['id'] not in carried and not item.get('announced_in')}
    unsure = {item['id']: ', '.join(item['same_release']) for item in manifest['changes'] if item.get('same_release')}
    credited = {item['id'] for item in manifest['changes'] if item.get('contributors')}
    verdicts = {row['id']: row.get('fault_was_live') for row in candidate.get('coverage', [])}
    problems = []
    for field, text in [('headline', candidate['headline']), *((f'bullet {i}', b['text']) for i, b in enumerate(candidate['bullets'], 1))]:
        if re.search(r'@[A-Za-z0-9-]', text):
            problems.append(f'{field} contains a GitHub mention; credits are supplied by the publisher')
    kept = set()
    for number, bullet in enumerate(candidate['bullets'], 1):
        if (bullet['group'], bullet['text']) in settled:
            kept.add((bullet['group'], bullet['text']))
            continue
        if bullet['group'] == 'Fixed':
            # A change that fixes nothing may stand beside the fix, but cannot carry the line alone.
            alone = all(source in unsure and verdicts.get(source) != 'yes' for source in bullet['sources'])
            for source in bullet['sources']:
                if source in unsure and (alone or verdicts.get(source) not in ('yes', 'none')):
                    remedy = 'tell what it brings under New' if source in credited else 'drop the line and put the change in left_out'
                    problems.append(f'bullet {number} "{bullet["text"]}" is a fix, but {source} came with {unsure[source]} and its '
                                    f'fault_was_live is not "yes": {remedy}')
        if not re.search(r'\w', CARD_MARK.sub('', bullet['text'])):
            problems.append(f'bullet {number} "{bullet["text"]}" says nothing besides a card name')
    for carried_id, item in carried.items():
        if not item.get('group') or (item['group'], item['title']) in kept:
            continue
        # Only a newer change may replace a line that already follows the style.
        if not any(carried_id in bullet['sources'] and newer.intersection(bullet['sources'])
                   for bullet in candidate['bullets']):
            problems.append(f'{carried_id} must stay as published: "{item["title"]}" under {item["group"]}, '
                            'unless its bullet also cites the newer change that made it outdated')
    if problems:
        raise ValueError('; '.join(problems))


def unknown_cards(names):
    """The names Scryfall has no card for. A name must match exactly; a front face counts."""
    names, known = sorted(names), set()
    for start in range(0, len(names), 75):  # The most one request takes.
        if start:
            time.sleep(0.1)
        request = urllib.request.Request('https://api.scryfall.com/cards/collection',
            # A split card is found by its front face, not by its full name.
            data=json.dumps({'identifiers': [{'name': name.split(' // ')[0]} for name in names[start:start + 75]]}).encode(),
            headers={'User-Agent': 'release-notes/1.0', 'Accept': 'application/json', 'Content-Type': 'application/json'})
        with urllib.request.urlopen(request, timeout=30) as response:
            for card in json.load(response)['data']:
                known.update((card['name'], card['name'].split(' // ')[0]))
    return set(names) - known


def check_card_marks(candidate, manifest):
    """Unmark names Scryfall does not know, or every new name when it does not answer.

    Names in lines published earlier today were checked then."""
    candidate['headline'] = CARD_MARK.sub(r'\1', candidate['headline'])
    checked = {name for item in manifest['changes'] if item.get('group') for name in CARD_MARK.findall(item['title'])}
    names = {name for bullet in candidate['bullets'] for name in CARD_MARK.findall(bullet['text'])} - checked
    if not names:
        return
    try:
        unknown = unknown_cards(names)
    except Exception as error:  # Any failure here costs only the marks, never the notes.
        print(f'Card names stay unmarked, Scryfall did not answer: {error}')
        unknown = names
    else:
        if unknown:
            print(f'Unmarked, not a card on Scryfall: {", ".join(sorted(unknown))}')
    for bullet in candidate['bullets']:
        bullet['text'] = CARD_MARK.sub(lambda match: match[1] if match[1] in unknown else match[0], bullet['text'])


def mark_cards(text, names):
    """`text` with the marks its writer forgot: `names` are the cards its facts mark."""
    if not names:
        return text
    name = re.compile(r'(?<!\w)(?:' + '|'.join(re.escape(name) for name in sorted(names, key=len, reverse=True)) + r')(?!\w)')
    # Split on the marks that are there; every second part is a marked name.
    return ''.join(f'**{part}**' if index % 2 else name.sub(r'**\g<0>**', part) for index, part in enumerate(CARD_MARK.split(text)))


def normalize_candidate(candidate):
    # Surrounding whitespace, such as a trailing newline, is harmless model noise;
    # strip it rather than spend the retry. Inner newlines and length still fail.
    def strip(value):
        return value.strip() if isinstance(value, str) else value
    if 'headline' in candidate:
        candidate['headline'] = strip(candidate['headline'])
    for bullet in candidate.get('bullets', []):
        bullet['text'] = strip(bullet.get('text'))
    for row in candidate.get('coverage', []):
        for key in ('fact', 'reason'):
            row[key] = ' '.join(row[key].split()) if isinstance(row.get(key), str) else row.get(key)
    return candidate


def arrange(candidate, manifest):
    """Settle each line's size and place, whatever the model answered: neither may fail a draft.

    Lines published earlier today go first, in their order, and an unchanged one keeps its size.
    So a new highlight never pushes out a published one: past the limit it is a normal line."""
    carried = {item['id']: item for item in manifest['changes'] if item['id'].startswith('carried:')}
    order = {carried_id: place for place, carried_id in enumerate(carried)}
    lines = {(bullet.get('group'), bullet['text']) for bullet in candidate['bullets']}
    unchanged = {carried_id for carried_id, item in carried.items() if (item.get('group'), item['title']) in lines}
    placed, kept = [], 0
    for bullet, sources in bullet_sources(candidate['bullets'], manifest['changes']):
        same = [source for source in sources if source in unchanged
                and (carried[source]['group'], carried[source]['title']) == (bullet.get('group'), bullet['text'])]
        if same:
            bullet['size'] = carried[same[0]].get('size', 'normal')
            kept += bullet['size'] == 'big'
        # A new line may also cite a published one that stays. That does not give it the place.
        places = [order[source] for source in same or sources if source in order and (same or source not in unchanged)]
        placed.append((min(places, default=len(order)), bool(same), bullet))
    placed.sort(key=lambda line: line[0])
    candidate['bullets'] = [bullet for *_, bullet in placed]
    free = MAX_HIGHLIGHTS - kept
    for _, published, bullet in placed:
        if published or bullet.get('size') == 'small':
            continue
        big = bullet.get('size') == 'big' and bullet.get('group') == 'New' and free > 0
        free -= big
        bullet['size'] = 'big' if big else 'normal'


RETRY_GUIDANCE = 'Answer again with the complete JSON.'
TEXT_LIMIT = 600
FACT_LIMIT = 4000
# Asked about a hundred changes at once, the model hands their titles back as facts.
FACT_BATCH = 20
EVIDENCE_BUDGET = 600000


def model_evidence(manifest):
    # Every change keeps its title, files and PR link; a large backlog shortens
    # each diff and description excerpt until the packet fits the budget.
    for limit in (4000, 2000, 1000, 500):
        packet = dict(manifest)
        packet['changes'] = []
        for item in manifest['changes']:
            compact = dict(item)
            if compact.pop('contributors', None):
                compact['credited'] = True
            if 'internal' in compact:
                compact = {key: item[key] for key in ('id', 'title', 'internal') if key in item}
            if 'diff' in compact:
                compact['diff'] = item['diff'][:limit]
                compact['diff_truncated'] = item['diff_truncated'] or len(item['diff']) > limit
            if 'description' in compact:
                description = item['description'] or ''
                compact['description'] = description[:limit]
                compact['description_truncated'] = len(description) > limit
            packet['changes'].append(compact)
        if len(json.dumps(packet)) <= EVIDENCE_BUDGET:
            break
    return packet


def json_schema(name, properties):
    return {'type': 'json_schema', 'json_schema': {'name': name, 'strict': True, 'schema': closed_object(properties)}}


def closed_object(properties):
    return {'type': 'object', 'properties': properties, 'required': list(properties), 'additionalProperties': False}


STRING = {'type': 'string'}


def facts_schema(items):
    def row(item):
        verdict = {'fault_was_live': {'type': 'string', 'enum': ['yes', 'no', 'none']}} if item.get('same_release') else {}
        return closed_object({**verdict, 'fact': STRING, 'audience': {'type': 'string', 'enum': ['player', 'internal', 'uncertain']},
                              'reason': STRING})
    return json_schema('facts', {item['id']: row(item) for item in items})


def lines_schema(ids):
    identifier = {'type': 'string', 'enum': ids}
    bullet = closed_object({'group': {'type': 'string', 'enum': list(GROUPS)}, 'size': {'type': 'string', 'enum': list(SIZES)},
                            'text': STRING, 'sources': {'type': 'array', 'items': identifier}})
    return json_schema('lines', {'bullets': {'type': 'array', 'items': bullet},
                                 'left_out': {'type': 'array', 'items': closed_object({'id': identifier, 'reason': STRING})}})


def request_error(error):
    """The status of a refused model request and the reason the reply gives for it.

    Only error.message is kept: the rest of the body can hold account ids, and the log is public."""
    try:
        message = json.load(error)['error']['message']
    except Exception:  # No readable body, not JSON, or another shape: the status alone.
        message = None
    if not isinstance(message, str) or not message.strip():
        return str(error)
    return f"{error}: {' '.join(message.split())[:ERROR_MESSAGE_LIMIT]}"


def internal_rows(manifest):
    """Coverage of the changes that a rule already decided, which the model is not asked about."""
    return [{'id': item['id'], 'audience': 'internal', 'fact': item.get('title') or item['id'], 'reason': item['internal']}
            for item in manifest['changes'] if 'internal' in item]


class Rejected(Exception):
    """A model request that gave no usable answer, with what was tried."""
    def __init__(self, attempts, reply):
        super().__init__('; '.join(f"attempt {n}: {a['error']}" for n, a in enumerate(attempts, 1) if 'error' in a))
        self.attempts, self.reply = attempts, reply


def ask(model, prompt, packet, schema, check):
    """(what `check` makes of the reply, the attempts). A reply that `check` refuses gets one retry naming the problem."""
    attempts, reply = [], None
    payload = {'model': model, 'messages': [{'role': 'system', 'content': (DATA / prompt).read_text()},
                                            {'role': 'user', 'content': json.dumps(packet, ensure_ascii=False)}],
               # Reasoning tokens count against max_tokens; the budget leaves room for the JSON after them.
               'response_format': schema, 'max_tokens': MAX_TOKENS, 'reasoning': {'effort': REASONING_EFFORT},
               'provider': {'require_parameters': True}}
    try:
        for last in (False, True):
            request = urllib.request.Request('https://openrouter.ai/api/v1/chat/completions',
                data=json.dumps(payload).encode(), headers={'Authorization': 'Bearer ' + os.environ['OPEN_ROUTER_API_KEY'],
                'Content-Type': 'application/json', 'HTTP-Referer': 'https://forgeweb.app', 'X-Title': 'Forge Web release notes'})
            # The attempts of both steps at REQUEST_TIMEOUT fit the notes job's timeout-minutes (release-notes.yml).
            try:
                with urllib.request.urlopen(request, timeout=REQUEST_TIMEOUT) as response:
                    result = json.load(response)
            except urllib.error.HTTPError as error:
                raise RuntimeError(request_error(error)) from error
            attempts.append({'usage': result.get('usage', {}), 'response': result.get('choices', [])})
            content = result['choices'][0]['message']['content']
            if not content:
                raise RuntimeError(f"Empty reply (finish_reason {result['choices'][0].get('finish_reason')})")
            try:
                # A reply of the wrong shape (a bare list, a line without sources) is the
                # model's mistake like any other: it goes to the retry, not out as a crash.
                reply = json.loads(content)
                if not isinstance(reply, dict):
                    raise ValueError(f'The reply must be one JSON object, not a {type(reply).__name__}')
                try:
                    return check(reply, last), attempts
                except (KeyError, TypeError, AttributeError) as error:
                    raise ValueError(f'Malformed reply: {type(error).__name__} {error}') from error
            except ValueError as error:
                attempts[-1]['error'] = str(error)
                payload['messages'] += [{'role': 'assistant', 'content': content},
                                        {'role': 'user', 'content': f'Validation failed: {error}. {RETRY_GUIDANCE}'}]
    except Exception as error:
        if not attempts or 'error' in attempts[-1]:
            attempts.append({'usage': {}})  # The request itself failed.
        attempts[-1]['error'] = str(error)
    raise Rejected(attempts, reply)


def ask_facts(model, manifest, batch):
    """What a batch of changes means for players, as coverage rows."""
    chosen = {item['id'] for item in batch}
    packet = {**model_evidence({**manifest, 'changes': batch}),
              'elsewhere': [{'id': item['id'], 'title': item.get('title')} for item in manifest['changes']
                            if item['id'] not in chosen and not item['id'].startswith('carried:')],
              'rejected': [example for example in json.loads((DATA / 'taste.json').read_text()) if example['kind'] == 'bs']}

    def check(reply, last):
        problems = []
        if last:
            # A fix for a fault nobody saw is no news. Asked twice, settle it here: the writer could place it nowhere.
            for value in reply.values():
                if value['audience'] == 'player' and value.get('fault_was_live') == 'no':
                    value['audience'] = 'internal'
        if set(reply) != chosen:
            problems.append(f'Answer for exactly these IDs: {sorted(chosen)}')
        rows = [{'id': key, **value} for key, value in reply.items()]
        def plain(text):
            return re.sub(r'\(#\d+\)|\W+', ' ', text).strip().lower()
        titles = {item['id']: plain(item.get('title') or '') for item in batch}
        for row in rows:
            if row['audience'] not in ('player', 'internal', 'uncertain') or not row['fact'].strip() or not row['reason'].strip():
                problems.append(f"{row['id']} needs an audience, a fact and a reason")
            elif max(len(row['fact']), len(row['reason'])) > FACT_LIMIT:
                problems.append(f"the fact and the reason of {row['id']} must each stay under {FACT_LIMIT} characters")
            elif row['audience'] == 'player' and row.get('fault_was_live') == 'no':
                problems.append(f"{row['id']} fixes a fault players never saw, so it is internal; if it also brings them something, "
                                'its fault_was_live is none and the fact tells only that')
            elif not last and row['audience'] == 'player' and plain(row['fact']) == titles.get(row['id']):
                problems.append(f"the fact of {row['id']} repeats its title; say what a player met before and meets now")
        if problems:
            raise ValueError('; '.join(problems))
        return rows
    return ask(model, 'facts.md', packet, facts_schema(batch), check)


def ask_lines(model, manifest, rows):
    """The day's entry from the facts, with the lines published earlier today kept."""
    carried = [item for item in manifest['changes'] if item['id'].startswith('carried:')]
    changes = {item['id']: item for item in manifest['changes']}
    told = [row for row in rows if row['audience'] == 'player' and not changes[row['id']].get('announced_in')]
    credited = {row['id'] for row in told if changes[row['id']].get('contributors')}
    packet = {'day': manifest['day'],
              'changes': [{'id': row['id'], 'fact': row['fact'],
                           **{key: row[key] for key in ('fault_was_live',) if row.get(key)},
                           **{key: changes[row['id']][key] for key in ('same_fix',) if changes[row['id']].get(key)},
                           **({'credited': True} if row['id'] in credited else {})} for row in told],
              'published_today': [{'id': item['id'], 'text': item['title'],
                                   **{key: item[key] for key in ('group', 'size', 'rewrite') if item.get(key)}} for item in carried],
              'examples': json.loads((DATA / 'taste.json').read_text())}

    published = {item['title'] for item in carried}
    cards = {row['id']: set(CARD_MARK.findall(row['fact'])) for row in told}

    def check(reply, last):
        bullets = [{**bullet, 'sources': list(bullet['sources'])} for bullet in reply['bullets']]
        for bullet in bullets:
            if bullet['text'] not in published:
                bullet['text'] = mark_cards(bullet['text'], set().union(*(cards.get(source, ()) for source in bullet['sources'])))
        # A published line repeated word for word is that line, whatever it cites.
        cited = {source for _, sources in bullet_sources(bullets, manifest['changes']) for source in sources}
        left_out = {row['id']: row['reason'] for row in reply['left_out'] if row['id'] not in cited}
        # A published line stays unless a new line cites it. The model never has to copy one.
        bullets += [{'group': item['group'], 'size': item.get('size', 'normal'), 'text': item['title'], 'sources': [item['id']]}
                    for item in carried if item['id'] not in cited and item.get('group')]
        candidate = normalize_candidate({
            # Highlights replaced the headline; a day that already has one keeps it.
            'headline': manifest.get('carried_headline', ''), 'bullets': bullets,
            'coverage': [{**row, 'audience': 'internal', 'reason': left_out[row['id']]} if row['id'] in left_out else dict(row) for row in rows]
                        + [{'id': item['id'], 'audience': 'player', 'fact': item['title'], 'reason': 'Published earlier today.'} for item in carried]
                        + internal_rows(manifest)})
        problems, crash = [], None
        if credited & set(left_out):
            problems.append(f'A contributed change gets a line: {sorted(credited & set(left_out))}')
        for step in (arrange, validate_candidate, validate_style):
            try:
                step(candidate, manifest)
            except ValueError as error:
                problems.append(str(error))
            except (KeyError, TypeError, AttributeError) as error:
                crash = crash or error
        if problems:
            # All at once: there is one retry, and a problem it does not name would fail it.
            raise ValueError('; '.join(problems))
        if crash:
            raise crash
        return candidate
    if not told and not any(item.get('rewrite') for item in carried):
        return check({'bullets': [], 'left_out': []}, True), []  # Nothing to write.
    return ask(model, 'write.md', packet, lines_schema([row['id'] for row in told] + [item['id'] for item in carried]), check)


def model_candidate(model, manifest):
    """Draft the entry in two steps, so that writing is not done with the accounting in mind:
    find what each change means for players, then write the lines from those facts alone."""
    started = time.monotonic()
    open_items = [item for item in manifest['changes'] if not item['id'].startswith('carried:') and 'internal' not in item]
    # A change that a published line already tells is settled.
    rows = [{'id': item['id'], 'audience': 'player', 'fact': item.get('title') or item['id'], 'reason': 'Announced earlier today.'}
            for item in open_items if item.get('announced_in')]
    fresh = [item for item in open_items if not item.get('announced_in')]
    batches = [fresh[start:start + FACT_BATCH] for start in range(0, len(fresh), FACT_BATCH)]
    attempts, reply, errors, candidate = [], None, [], None
    with ThreadPoolExecutor(max_workers=4) as pool:
        jobs = [pool.submit(ask_facts, model, manifest, batch) for batch in batches]
        for job in jobs:
            try:
                found, tried = job.result()
                rows += found
                attempts += tried
            except Rejected as error:
                attempts += error.attempts
                reply = error.reply
                errors.append(f'facts: {error}')
    if not errors:
        try:
            candidate, tried = ask_lines(model, manifest, rows)
            attempts += tried
        except Rejected as error:
            attempts += error.attempts
            reply = error.reply
            errors.append(f'lines: {error}')
    result = {'model': model, 'usage': {key: sum(a['usage'].get(key, 0) for a in attempts) for key in ('prompt_tokens', 'completion_tokens')},
              'total_cost': sum(a['usage'].get('cost', 0) for a in attempts), 'attempts': attempts,
              'seconds': round(time.monotonic() - started, 2)}
    if errors:
        # Name every attempt's failure in the error; generate() prints it with the rejected reply.
        return {**result, 'error': '; '.join(errors), 'raw_candidate': reply}
    return {**result, 'candidate': candidate}


def bullet_sources(bullets, changes):
    # A line can cite earlier changes and also retain the exact wording of another line.
    carried = {}
    for item in changes:
        if item['id'].startswith('carried:') and item.get('group') and 'title' in item:
            carried.setdefault((item['group'], item['title'].strip()), []).append(item['id'])
    for bullet in bullets:
        implicit = carried.get((bullet.get('group'), bullet['text'].strip()), [])
        yield bullet, list(dict.fromkeys([*bullet['sources'], *implicit]))


def entry(day, candidate, changes=()):
    by_source = {item['id']: item.get('contributors', []) for item in changes}
    parts = [f'## {day}', *([f"### {candidate['headline']}"] if candidate['headline'] else [])]
    sections = {place: [] for place in SECTIONS.values()}
    for bullet, sources in bullet_sources(candidate['bullets'], changes):
        suffix = credit_text(author for source in sources for author in by_source.get(source, []))
        sections[bullet['group'], bullet.get('size', 'normal')].append(f"- {bullet['text']}{suffix}")
    for section, place in SECTIONS.items():
        if sections[place]:
            parts += [f'#### {section}', '\n'.join(sections[place])]
    return '\n\n'.join(parts) + '\n'


def generate(manifest, output, model=MODEL):
    output.mkdir(parents=True, exist_ok=True)
    write_json(output / 'manifest.json', manifest)
    evidence = model_evidence(manifest)
    write_json(output / 'model-evidence.json', evidence)
    if len(json.dumps(evidence)) > EVIDENCE_BUDGET:
        raise ValueError('Evidence exceeds draft budget; publish the backlog in smaller verified bundles')
    if any(item.get('rewrite') or not item['id'].startswith('carried:') and 'internal' not in item for item in manifest['changes']):
        result = model_candidate(model, manifest)
    else:
        carried = [item for item in manifest['changes'] if 'internal' not in item]
        candidate = {'headline': manifest.get('carried_headline', ''),
                     'bullets': [{'group': item['group'], 'size': item.get('size', 'normal'), 'text': item['title'], 'sources': [item['id']]}
                                 for item in carried],
                     'coverage': [{'id': item['id'], 'audience': 'player', 'fact': item['title'],
                                   'reason': 'Previously published copy retained unchanged.'} for item in carried] + internal_rows(manifest)}
        result = {'model': MODEL, 'skipped': 'No shipped changes for players', 'usage': {}, 'total_cost': 0, 'seconds': 0,
                  'candidate': candidate}
    if 'error' not in result:
        check_card_marks(result['candidate'], manifest)
    write_json(output / 'draft.json', result)
    if 'error' in result:
        # The runner's files do not survive it, so the log keeps the rejected draft:
        # each attempt's error and the last candidate, built only from public sources.
        print('Rejected draft:\n' + json.dumps({'errors': [a.get('error') for a in result.get('attempts', [])],
                                                'candidate': result.get('raw_candidate')}, indent=2), flush=True)
        raise ValueError('Draft failed; the rejected draft is printed above: ' + result['error'])
    validate_candidate(result['candidate'], manifest)
    (output / 'draft.md').write_text(entry(manifest['day'], result['candidate'], manifest['changes']))
    return result


def preview(tag, output, model=MODEL):
    """Write a published day again from the working tree's prompt and examples. Publishes nothing.

    The evidence is collected once and kept in `output`, so each run compares only the wording."""
    evidence = output / 'evidence.json'
    if not evidence.exists():
        output.mkdir(parents=True, exist_ok=True)
        deployed = asset(tag, 'manifest.json')
        deployment = {key: deployed[key] for key in ('frontend', 'backend', 'run_id', 'deployed_at', 'kind')}
        body = next(release['body'] for release in releases() if release['tag_name'] == tag)
        (output / 'published.md').write_text(published_entry(deployed['day'], deployed['run_id'], body))
        write_json(evidence, collect(deployment, whole_day=True))
    manifest = json.loads(evidence.read_text())
    if manifest['run_id'] != int(tag.split('-')[1]):
        raise ValueError(f"{output} holds the evidence of deploy-{manifest['run_id']}")
    target = output / f"run-{len(list(output.glob('run-*'))) + 1}"
    result = generate(manifest, target, model)
    print(f"{target / 'draft.md'}: {model}, {result['seconds']} s, ${result['total_cost']:.4f}. "
          f"Published text: {output / 'published.md'}")


def publication_snapshot(manifest, candidate):
    fields = ('schema', 'day', 'frontend', 'backend', 'run_id', 'deployed_at', 'kind')
    public = {key: manifest[key] for key in fields if key in manifest}
    public['baseline'] = {key: value for key, value in manifest.get('baseline', {}).items() if key in fields}
    cited = {source for _, sources in bullet_sources(candidate['bullets'], manifest['changes']) for source in sources}
    public['changes'] = [{'id': item['id'], **({key: item[key] for key in ('title', 'group', 'size', 'rewrite') if key in item}
                                                if item['id'].startswith('carried:') else {}),
                          **{key: item[key] for key in ('announced_in', 'same_release') if item.get(key)},
                          **({'contributors': item['contributors']} if item['id'] in cited and item.get('contributors') else {})}
                         for item in manifest['changes']]
    draft = {'candidate': {'headline': candidate['headline'],
        'bullets': [{key: bullet[key] for key in ('group', 'size', 'text', 'sources') if key in bullet} for bullet in candidate['bullets']],
        'coverage': [
        {'id': row['id'], 'audience': row['audience'], 'fact': 'Source classified.', 'reason': 'Source classified.'}
        for row in candidate['coverage']]}}
    return public, draft


def ensure_tag(tag, sha):
    # A release created with a target commit needs the workflows permission whenever the
    # default branch has since changed a workflow, and the Actions token cannot hold it.
    # Creating the tag ref first and releasing that tag needs only contents: write.
    try:
        ref = api(f'repos/{REPO}/git/ref/tags/{tag}')
    except subprocess.CalledProcessError:
        run('gh', 'api', '--method', 'POST', f'repos/{REPO}/git/refs', '-f', f'ref=refs/tags/{tag}', '-f', f'sha={sha}')
        return
    if ref['object']['sha'] != sha:
        raise ValueError(f'Tag {tag} points at {ref["object"]["sha"]}, not the deployed frontend {sha}')


def draft(deployment, output, base=None, reuse_existing=False):
    run_info = api(f"repos/{REPO}/actions/runs/{deployment['run_id']}")
    if (run_info['conclusion'] != 'success' or run_info['head_branch'] != 'main'
            or run_info['path'] != '.github/workflows/publish-web.yml'
            or run_info['head_sha'] != deployment['frontend']):
        raise ValueError('Notes require a successful main deployment of this frontend SHA')
    tag = f"deploy-{deployment['run_id']}"
    existing = next((r for r in releases() if r['tag_name'] == tag), None)
    if existing and reuse_existing:
        output.mkdir(parents=True, exist_ok=True)
        (output / 'draft.md').write_text(existing['body'])
        print(f'Reusing generated notes for {tag}')
        return
    if existing and not existing['draft']:
        raise ValueError('Published release is immutable to regeneration; create a new deployment draft')
    if base is None and existing:
        base = asset(tag, 'manifest.json')['baseline']
    manifest = collect(deployment, base)
    generate(manifest, output)
    if any(r['tag_name'] == tag for r in releases()):
        gh('release', 'edit', tag, '--notes-file', str(output / 'draft.md'))
    else:
        ensure_tag(tag, deployment['frontend'])
        gh('release', 'create', tag, '--verify-tag', '--draft', '--title', manifest['day'], '--notes-file', str(output / 'draft.md'))
    public = output / 'public'
    public.mkdir(exist_ok=True)
    manifest_snapshot, draft_snapshot = publication_snapshot(manifest, json.loads((output / 'draft.json').read_text())['candidate'])
    write_json(public / 'manifest.json', manifest_snapshot)
    write_json(public / 'draft.json', draft_snapshot)
    gh('release', 'upload', tag, str(public / 'manifest.json'), str(public / 'draft.json'), '--clobber')
    print(f'Draft {tag}: {output / "draft.md"}')


def without_lines(manifest, candidate, lines):
    """The stored entry of a published run without these lines, exactly as published.

    A change that no remaining line announces becomes internal, and collect() keeps it so."""
    lines = {split_credit(line)[0] for line in lines}
    kept = [bullet for bullet in candidate['bullets'] if bullet['text'] not in lines]
    unknown = sorted(lines - {bullet['text'] for bullet in candidate['bullets']})
    if unknown:
        raise ValueError(f'Not a line of this entry: {unknown}')
    if not kept:
        raise ValueError('This would take back every line of the day; an empty entry cannot be published')
    cited = {source for _, sources in bullet_sources(kept, manifest['changes']) for source in sources}
    gone = {item['id'] for item in manifest['changes'] if item['id'].startswith('carried:') and item['id'] not in cited}
    changes, internal = [], set()
    for item in manifest['changes']:
        if item['id'] in gone:
            continue
        item = dict(item)
        if item['id'] not in cited:
            item.pop('contributors', None)
        announced = [carried for carried in item.pop('announced_in', []) if carried not in gone]
        if announced:
            item['announced_in'] = announced
        elif item['id'] not in cited:
            internal.add(item['id'])
        changes.append(item)
    coverage = [{**row, 'audience': 'internal'} if row['id'] in internal and row['audience'] == 'player' else row
                for row in candidate['coverage'] if row['id'] not in gone]
    manifest, candidate = {**manifest, 'changes': changes}, {**candidate, 'bullets': kept, 'coverage': coverage}
    validate_candidate(candidate, manifest)
    return manifest, candidate


def corrected_line(manifest, candidate, line, text=None, size=None, position=None):
    """The stored entry with one line reworded, resized or moved to a place, from 1, under its heading."""
    line = split_credit(line)[0]
    # A line can rest on an earlier line only by having its exact words, so name every source before they change.
    bullets = [{**bullet, 'sources': sources} for bullet, sources in bullet_sources(candidate['bullets'], manifest['changes'])]
    bullet = next((bullet for bullet in bullets if bullet['text'] == line), None)
    if not bullet:
        raise ValueError(f'Not a line of this entry: {line!r}')
    if text is not None:
        bullet['text'] = split_credit(text)[0].strip()
    if size:
        bullet['size'] = size
    if position is not None:
        def place(other):
            return other['group'], other.get('size', 'normal')
        peers = [other for other in bullets if place(other) == place(bullet) and other is not bullet]
        if not 1 <= position <= len(peers) + 1:
            raise ValueError(f'Position must be 1 to {len(peers) + 1}')
        peers.insert(position - 1, bullet)
        bullets = [other for other in bullets if place(other) != place(bullet)] + peers
    candidate = {**candidate, 'bullets': bullets}
    validate_candidate(candidate, manifest)
    return manifest, candidate


def amend(tag, output, change):
    """Correct the stored entry of the day's latest run. Publishing the run again puts it live."""
    manifest = asset(tag, 'manifest.json')
    if manifest['run_id'] <= REWRITTEN_THROUGH:
        raise ValueError('This day is in history.md; edit it there')
    # A draft counts too: its publication failed, and its rerun would bring the lines back. Its title is the day.
    later = max(((int(release['tag_name'].split('-')[1]), release['draft']) for release in releases()
                 if release['name'] == manifest['day']), default=(0, False))
    if later[0] > manifest['run_id']:
        raise ValueError(f"The day has a later {'unpublished draft' if later[1] else 'published run'}: "
                         f'correct deploy-{later[0]} and publish that run')
    manifest, candidate = change(manifest, asset(tag, 'draft.json')['candidate'])
    output.mkdir(parents=True, exist_ok=True)
    write_json(output / 'manifest.json', manifest)
    write_json(output / 'draft.json', {'candidate': candidate})
    (output / 'draft.md').write_text(entry(manifest['day'], candidate, manifest['changes']))
    gh('release', 'upload', tag, str(output / 'manifest.json'), str(output / 'draft.json'), '--clobber')
    gh('release', 'edit', tag, '--notes-file', str(output / 'draft.md'))
    print(f'Corrected {tag}. Publish it: gh workflow run release-notes.yml --repo {REPO} '
          f"-f mode=publish -f run_id={manifest['run_id']}")


def remember(example):
    """Add an example to the ones the writer reads. It counts once the change to taste.json is merged."""
    path = DATA / 'taste.json'
    path.write_text(json.dumps([*json.loads(path.read_text()), example], indent=2, ensure_ascii=False) + '\n')


# The server's `notes` command refuses a larger payload.
FEED_LIMIT = 65536


def bounded_feed(blocks):
    """Join {day: entry} newest first, leaving out the oldest days past FEED_LIMIT bytes.

    The newest day always stays. Returns the text and the days left out."""
    days = sorted(blocks, reverse=True)
    text = blocks[days[0]].strip() + '\n'
    for index, day in enumerate(days[1:], 1):
        longer = f'{text}\n{blocks[day].strip()}\n'
        if len(longer.encode()) > FEED_LIMIT:
            return text, days[index:]
        text = longer
    return text, []


def feed(tag, output):
    manifest = asset(tag, 'manifest.json')
    candidate = asset(tag, 'draft.json')['candidate']
    if not candidate['bullets']:
        print('No player changes; public feed unchanged')
        return
    rewritten = history()
    if manifest['run_id'] <= REWRITTEN_THROUGH and manifest['day'] in rewritten:
        selected = rewritten[manifest['day']]
    else:
        validate_candidate(candidate, manifest)
        selected = entry(manifest['day'], candidate, manifest['changes'])
    all_releases = releases()
    entries = {}
    for release in all_releases:
        if release['draft'] or release['tag_name'] == tag:
            continue
        other = asset(release['tag_name'], 'manifest.json')
        day = other['day']
        if day == manifest['day'] and other['run_id'] > manifest['run_id']:
            raise ValueError('A newer deployment for this day was already published')
        if day not in entries or entries[day][0] < other['run_id']:
            entries[day] = (other['run_id'], published_entry(day, other['run_id'], release['body']))
    entries[manifest['day']] = (manifest['run_id'], selected)
    for day, block in rewritten.items():
        entries.setdefault(day, (0, block))
    blocks = {day: backfill_credit(day, block) for day, (_, block) in entries.items()}
    output.mkdir(parents=True, exist_ok=True)
    (output / 'selected.md').write_text(blocks[manifest['day']])
    text, omitted = bounded_feed(blocks)
    (output / 'whats-new.md').write_text(text, encoding='utf-8')
    # The changelog page keeps every day; publishing it is a separate, later step.
    (output / 'changelog.md').write_text(
        '\n'.join(blocks[day].strip() + '\n' for day in sorted(blocks, reverse=True)), encoding='utf-8')
    if omitted:
        print(f'Left out of the feed to fit {FEED_LIMIT} bytes: {", ".join(omitted)}')
    print(f'Ready: {output / "whats-new.md"}, {len(text.encode())} bytes')


DAY_ID = re.compile(r'<article class="changelog-day" id="([0-9-]+)"')


def line_html(text):
    # The page turns the marked names into card previews; without JavaScript they are plain text.
    plain, authors = split_credit(text)
    html = CARD_MARK.sub(r'<span class="changelog-card">\1</span>', escape(plain))
    if authors:
        links = ', '.join(f'<a href="https://github.com/{name}" target="_blank" rel="noopener noreferrer">@{name}</a>'
                          for name in authors)
        html += f'<span class="changelog-credit"> by {links}</span>'
    return html


def changelog_day(block):
    iso, headline, lines = parse_entry(block)
    day = date.fromisoformat(iso)
    shown, folded, count = '', '', 0
    for section, items in groupby(lines, lambda line: line[0]):
        group, size = SECTIONS.get(section, (section, 'normal'))
        items = [f'<li>{line_html(text)}</li>' for _, text in items]
        kind = ' class="changelog-highlights"' if size == 'big' else ''
        html = (f'<h4>{escape(group if size == "small" else section)}</h4>' if section else '') + f'<ul{kind}>{"".join(items)}</ul>'
        if size == 'small':
            folded, count = folded + html, count + len(items)
        else:
            shown += html
    if folded and shown:
        folded = f'<details class="changelog-more"><summary>Show more ({count})</summary>{folded}</details>'
    return day, ''.join((
        f'<article class="changelog-day" id="{day}">',
        f'<a class="changelog-date" href="#{day}"><time datetime="{day}">{day:%B} {day.day}</time></a><div>',
        f'<h3>{escape(headline)}</h3>' if headline else '',
        shown, folded, '</div></article>\n'))


def changelog_html(source):
    """The changelog page's entries, from a full history of dated blocks, newest first.

    The web server puts them in the built page, whose styles and scripts change with each release."""
    days = [changelog_day(block) for block in re.split(r'(?=^## )', source, flags=re.M) if block.strip()]
    months = [(month, [html for _, html in group]) for month, group in groupby(days, lambda item: item[0].replace(day=1))]
    links = ''.join(f'<a href="#{month:%Y-%m}">{month:%B %Y}</a>' for month, _ in months)
    sections = ''.join(f'<section id="{month:%Y-%m}"><h2>{month:%B %Y}</h2>\n{"".join(items)}</section>\n' for month, items in months)
    version = hashlib.sha256(source.encode()).hexdigest()
    return f'<nav class="changelog-months" aria-label="Months" data-version="{version}">{links}</nav>\n{sections}'


def changelog(source, current, output):
    """Render the entries, refusing to drop a day the public page already shows."""
    rendered = changelog_html(source.read_text(encoding='utf-8'))
    lost = sorted(set(DAY_ID.findall(current.read_text(encoding='utf-8'))) - set(DAY_ID.findall(rendered)))
    if lost:
        raise ValueError(f'The new changelog would lose published days: {", ".join(lost)}')
    output.write_text(rendered, encoding='utf-8')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest='command', required=True)
    draft_parser = sub.add_parser('draft')
    draft_parser.add_argument('--deployment', type=Path, required=True)
    draft_parser.add_argument('--base')
    draft_parser.add_argument('--reuse-existing', action='store_true')
    draft_parser.add_argument('--output', type=Path, required=True)
    preview_parser = sub.add_parser('preview', help='Try the current prompt on a published day; publishes nothing')
    preview_parser.add_argument('--tag', required=True)
    preview_parser.add_argument('--model', default=MODEL)
    preview_parser.add_argument('--output', type=Path, required=True)
    feed_parser = sub.add_parser('feed')
    feed_parser.add_argument('--tag', required=True)
    feed_parser.add_argument('--output', type=Path, required=True)
    retract_parser = sub.add_parser('retract')
    retract_parser.add_argument('--tag', required=True)
    retract_parser.add_argument('--line', action='append', required=True, help='A published line, word for word')
    retract_parser.add_argument('--output', type=Path, required=True)
    correct_parser = sub.add_parser('correct')
    correct_parser.add_argument('--tag', required=True)
    correct_parser.add_argument('--line', required=True, help='The published line, word for word')
    correct_parser.add_argument('--text', help='Its new wording')
    correct_parser.add_argument('--reason', help='Why --text reads better; saves the pair as an example for the writer')
    correct_parser.add_argument('--size', choices=SIZES)
    correct_parser.add_argument('--position', type=int, help='Its new place under its heading, 1 for the top')
    correct_parser.add_argument('--output', type=Path, required=True)
    changelog_parser = sub.add_parser('changelog')
    for name in ('source', 'current', 'output'):
        changelog_parser.add_argument(f'--{name}', type=Path, required=True)
    feedback = sub.add_parser('feedback')
    feedback.add_argument('kind', choices=['like', 'dislike', 'bs'])
    feedback.add_argument('--text', required=True)
    feedback.add_argument('--reason', required=True)
    args = parser.parse_args()
    if args.command == 'draft':
        deployment = json.loads(args.deployment.read_text())
        required = {'frontend', 'backend', 'run_id', 'deployed_at', 'kind'}
        if set(deployment) != required:
            raise ValueError('Unexpected deployment fields')
        draft(deployment, args.output.resolve(), args.base, args.reuse_existing)
    elif args.command == 'preview':
        preview(args.tag, args.output.resolve(), args.model)
    elif args.command == 'feed':
        feed(args.tag, args.output.resolve())
    elif args.command == 'retract':
        amend(args.tag, args.output.resolve(), lambda manifest, candidate: without_lines(manifest, candidate, args.line))
    elif args.command == 'correct':
        if args.text is args.size is args.position is None:
            parser.error('correct needs --text, --size or --position')
        amend(args.tag, args.output.resolve(), lambda manifest, candidate:
              corrected_line(manifest, candidate, args.line, args.text, args.size, args.position))
        if args.text is not None and args.reason:
            remember({'kind': 'rewrite', 'text': args.line, 'better': args.text, 'reason': args.reason})
            print('Saved the rewording to taste.json. Merge it to teach the writer.')
    elif args.command == 'changelog':
        changelog(args.source, args.current, args.output)
    else:
        remember({'kind': args.kind, 'text': args.text, 'reason': args.reason})


if __name__ == '__main__':
    main()
