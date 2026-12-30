import copy
import importlib.util
import io
from pathlib import Path
import tempfile
import unittest
from unittest.mock import MagicMock, patch

spec = importlib.util.spec_from_file_location('notes', Path(__file__).with_name('release_notes.py'))
notes = importlib.util.module_from_spec(spec)
spec.loader.exec_module(notes)


# A deployment after the ones whose text history.md replaces.
NEWER = notes.REWRITTEN_THROUGH + 1


class ReleaseNotesTest(unittest.TestCase):
    def test_evidence_coverage_and_carry_forward(self):
        manifest = {'changes': [{'id': 'web:a'}, {'id': 'carried:0', 'title': 'Earlier fix remains available.'}]}
        candidate = {'headline': 'Clearer cards', 'bullets': [{'group': 'Fixed', 'text': 'Earlier fix remains available.', 'sources': ['carried:0']}],
                     'coverage': [{'id': 'web:a', 'audience': 'internal', 'fact': 'CI changed.', 'reason': 'No player effect.'},
                                  {'id': 'carried:0', 'audience': 'player', 'fact': 'Earlier fix.', 'reason': 'Already approved.'}]}
        notes.validate_candidate(candidate, manifest)
        for mutate in (lambda c: c['coverage'].pop(), lambda c: c['coverage'][0].update(id='invented'),
                       lambda c: c['bullets'].clear(), lambda c: c['bullets'][0].update(sources=['web:a'])):
            invalid = copy.deepcopy(candidate); mutate(invalid)
            with self.assertRaises(ValueError):
                notes.validate_candidate(invalid, manifest)

    SUPERSEDED = {'day': '2026-12-12', 'changes': [{'id': 'web:b', 'title': 'Wasm engine for every device'},
                              {'id': 'carried:0', 'title': 'The Wasm engine runs for a share of desktop browsers.'}]}

    def superseding_candidate(self, sources):
        return {'headline': 'Faster engine everywhere',
                'bullets': [{'group': 'New', 'text': 'The Wasm engine now runs on every device.', 'sources': sources}],
                'coverage': [{'id': 'web:b', 'audience': 'player', 'fact': 'Wasm for all.', 'reason': 'Visible.'},
                             {'id': 'carried:0', 'audience': 'player', 'fact': 'Partial rollout.', 'reason': 'Superseded by web:b.'}]}

    def test_superseded_carried_bullet_may_be_rewritten_when_it_cites_the_carried_id(self):
        notes.validate_candidate(self.superseding_candidate(['carried:0', 'web:b']), self.SUPERSEDED)
        with self.assertRaisesRegex(ValueError, r"missing carried IDs: \['carried:0'\]"):
            notes.validate_candidate(self.superseding_candidate(['web:b']), self.SUPERSEDED)

    def test_text_errors_name_the_field_and_the_rule(self):
        base = self.superseding_candidate(['carried:0', 'web:b'])
        cases = ((lambda c: c['bullets'].append({'group': 'New', 'text': 'One\ntwo', 'sources': ['web:b']}), 'bullet 2 text contains a newline'),
                 (lambda c: c['bullets'][0].update(text=' '), 'bullet 1 text is empty'),
                 (lambda c: c['bullets'][0].update(text=None), 'bullet 1 text is not a string'),
                 (lambda c: c['coverage'][1].update(fact='x' * 4001), 'coverage carried:0 fact is 4001 characters, over the 4000 limit'),
                 (lambda c: c['coverage'][0].update(reason=None), 'coverage web:b reason is not a string'))
        for mutate, message in cases:
            invalid = copy.deepcopy(base); mutate(invalid)
            with self.subTest(message), self.assertRaisesRegex(ValueError, f'^{message}$'):
                notes.validate_candidate(invalid, self.SUPERSEDED)

    def test_every_player_change_needs_a_citing_bullet(self):
        manifest = {'changes': [{'id': 'web:replay'}, {'id': 'leyline:irma'}]}
        candidate = {'headline': 'Fewer broken games',
                     'bullets': [{'group': 'Fixed', 'text': 'Error reports keep every choice.', 'sources': ['web:replay']}],
                     'coverage': [{'id': 'web:replay', 'audience': 'player', 'fact': 'Reports.', 'reason': 'Visible.'},
                                  {'id': 'leyline:irma', 'audience': 'player', 'fact': 'Irma fix.', 'reason': 'Visible.'}]}
        with self.assertRaisesRegex(ValueError, r"uncited player IDs: \['leyline:irma'\]$"):
            notes.validate_candidate(candidate, manifest)
        candidate['bullets'][0]['sources'].append('leyline:irma')
        notes.validate_candidate(candidate, manifest)

    def test_candidate_field_error_names_missing_and_extra_fields(self):
        candidate = notes.normalize_candidate({'title': 'Fixes', 'bullets': [], 'coverage': []})
        with self.assertRaisesRegex(ValueError, r"^Unexpected candidate fields: missing \['headline'\], extra \['title'\]$"):
            notes.validate_candidate(candidate, {'changes': []})

    def style_errors(self, lines, changes, headline=''):
        candidate = {'headline': headline, 'bullets': [{'group': group, 'text': text, 'sources': sources} for group, text, sources in lines]}
        try:
            notes.validate_style(candidate, {'changes': changes})
        except ValueError as error:
            return str(error)

    def test_a_line_without_words_or_a_group_is_refused_by_name(self):
        change = [{'id': 'web:a'}]
        self.assertIn('says nothing besides a card name', self.style_errors([('Fixed', '**Herigast, Erupting Nullkite**', ['web:a'])], change))
        candidate = self.superseding_candidate(['carried:0', 'web:b'])
        for group in ('', 'Improved', None):
            candidate['bullets'][0]['group'] = group
            with self.assertRaisesRegex(ValueError, '^bullet 1 "The Wasm engine now runs on every device." has no group; use New or Fixed$'):
                notes.validate_candidate(candidate, self.SUPERSEDED)

    def test_a_day_without_a_big_change_has_no_headline_anywhere(self):
        candidate = self.superseding_candidate(['carried:0', 'web:b'])
        candidate['headline'] = ''
        candidate['bullets'].append({'group': 'Fixed', 'text': '**Ponder**: froze', 'sources': ['web:b']})
        notes.validate_candidate(candidate, self.SUPERSEDED)
        body = notes.entry('2026-12-25', candidate)
        self.assertEqual(body, '## 2026-12-25\n\n#### New\n\n- The Wasm engine now runs on every device.\n\n'
                               '#### Fixed\n\n- **Ponder**: froze\n')
        self.assertNotIn('<h3>', notes.changelog_html(body))
        self.assertIn('<h4>Fixed</h4><ul><li><span class="changelog-card">Ponder</span>: froze</li></ul>', notes.changelog_html(body))

    def test_carried_text_is_rewritten_once_and_then_left_alone(self):
        long = 'A line from before the current style, ' + 'which explains far too much ' * 5
        old = {'id': 'carried:0', 'title': long, 'rewrite': True}
        self.assertIsNone(self.style_errors([('New', 'The short version', ['carried:0'])], [old]))
        # A line that follows the style stays word for word.
        settled = {'id': 'carried:0', 'title': 'Names lost: ' + 'word ' * 12, 'group': 'New'}
        self.assertIsNone(self.style_errors([('New', settled['title'], ['carried:0', 'web:a'])], [settled, {'id': 'web:a'}]))
        for group, text in (('New', 'Reworded'), ('Fixed', settled['title'])):
            self.assertIn('carried:0 must stay as published', self.style_errors([(group, text, ['carried:0'])], [settled, {'id': 'web:a'}]))
        self.assertIsNone(self.style_errors([('New', 'Now for everyone', ['carried:0', 'web:a'])], [settled, {'id': 'web:a'}]))
        # A change the line already announced is no reason to reword it.
        self.assertIn('carried:0 must stay as published', self.style_errors(
            [('New', 'Now for everyone', ['carried:0', 'web:a'])], [settled, {'id': 'web:a', 'announced_in': ['carried:0']}]))

    def test_a_deployment_reads_the_groups_and_marks_of_the_days_earlier_entry(self):
        def carried(run_id, body):
            manifest = {'day': '2026-12-12', 'run_id': run_id, 'changes': []}
            deployment = {'frontend': 'f'*40, 'backend': 'f'*40, 'run_id': run_id + 1, 'deployed_at': '2026-12-12T15:00:00Z', 'kind': 'full'}
            with patch.object(notes, 'releases', return_value=[{'tag_name': 'deploy-1', 'draft': False, 'body': body}]), \
                    patch.object(notes, 'asset', side_effect=lambda tag, name: manifest if name == 'manifest.json' else {'candidate': {'bullets': [], 'coverage': []}}), \
                    patch.object(notes, 'changes', return_value=[]), patch.object(notes, 'pin', return_value='0'*40):
                result = notes.collect(deployment, base={'day': '2026-12-11', 'frontend': 'a'*40, 'backend': 'a'*40})
            return result['carried_headline'], [{key: item.get(key) for key in ('title', 'group', 'rewrite')} for item in result['changes']]
        self.assertEqual(carried(NEWER, '## 2026-12-12\n\n#### Fixed\n\n- **Ponder**: froze\n'),
                         ('', [{'title': '**Ponder**: froze', 'group': 'Fixed', 'rewrite': None}]))
        self.assertEqual(carried(NEWER, '## 2026-12-12\n\n### Day\n\n- Old text.\n'),
                         ('Day', [{'title': 'Old text.', 'group': None, 'rewrite': True}]))
        # A deployment whose text was rewritten carries the rewritten lines, not its release body.
        headline, lines = carried(notes.REWRITTEN_THROUGH, '## 2026-12-12\n\n### Day\n\n- Old text.\n')
        self.assertNotIn('Old text.', str(lines))
        self.assertEqual((headline, lines[0]['group'], lines[-1]['group']), ('', 'New', 'Fixed'))

    def test_card_marks_survive_only_for_names_scryfall_knows(self):
        def check(text, reply, changes=()):
            candidate = {'headline': 'A day for **Ponder**', 'bullets': [{'group': 'Fixed', 'text': text, 'sources': []}]}
            with patch.object(notes.urllib.request, 'urlopen', side_effect=reply) as urlopen, patch('sys.stdout', new_callable=io.StringIO):
                notes.check_card_marks(candidate, {'changes': list(changes)})
            self.assertEqual(candidate['headline'], 'A day for Ponder')
            return candidate['bullets'][0]['text'], urlopen
        def found(*names):
            response = MagicMock()
            response.__enter__.return_value = io.BytesIO(notes.json.dumps({'data': [{'name': name} for name in names]}).encode())
            return [response]
        text = '**Ponder**, **Pondr**, **Fire // Ice** and **Bonecrusher Giant**: froze'
        result, urlopen = check(text, found('Ponder', 'Fire // Ice', 'Bonecrusher Giant // Stomp'))
        self.assertEqual(result, '**Ponder**, Pondr, **Fire // Ice** and **Bonecrusher Giant**: froze')
        request = urlopen.call_args.args[0]
        self.assertEqual([row['name'] for row in notes.json.loads(request.data)['identifiers']], ['Bonecrusher Giant', 'Fire', 'Ponder', 'Pondr'])
        self.assertTrue(request.get_header('User-agent') and request.get_header('Accept'))
        # A different capital or a back face is another name than the one printed on the front.
        self.assertEqual(check('**ponder** and **Stomp**: froze', found('Ponder', 'Bonecrusher Giant // Stomp'))[0], 'ponder and Stomp: froze')
        for failure in (OSError('timed out'), notes.urllib.error.URLError('down'), [MagicMock()]):
            self.assertEqual(check(text, failure)[0], text.replace('**', ''))
        # A line published earlier today keeps its mark without asking again.
        settled = {'id': 'carried:0', 'title': '**Ponder**: froze', 'group': 'Fixed'}
        result, urlopen = check(settled['title'], OSError('down'), [settled])
        self.assertEqual(result, settled['title'])
        urlopen.assert_not_called()

    def test_scryfall_outage_does_not_stop_the_draft(self):
        candidate = {'headline': '', 'bullets': [{'group': 'Fixed', 'text': '**Ponder**: froze', 'sources': ['web:a']}],
                     'coverage': [{'id': 'web:a', 'audience': 'player', 'fact': 'Fix.', 'reason': 'Visible.'}]}
        manifest = {'day': '2026-12-25', 'changes': [{'id': 'web:a'}]}
        with tempfile.TemporaryDirectory() as directory, patch.object(notes, 'model_candidate', return_value={'candidate': candidate}), \
                patch.object(notes.urllib.request, 'urlopen', side_effect=OSError('down')), patch('sys.stdout', new_callable=io.StringIO):
            notes.generate(manifest, Path(directory))
            self.assertEqual((Path(directory) / 'draft.md').read_text(), '## 2026-12-25\n\n#### Fixed\n\n- Ponder: froze\n')

    def test_rewritten_history_follows_the_style_and_a_rerun_keeps_it(self):
        history = notes.history()
        days = list(history)
        self.assertEqual(days, sorted(days, reverse=True))
        for day, block in history.items():
            _, headline, lines = notes.parse_entry(block)
            self.assertTrue(lines, day)
            self.assertIsNone(self.style_errors([(*line, []) for line in lines], [], headline), day)
            self.assertLessEqual({group for group, _ in lines}, set(notes.GROUPS), day)
        # Rerunning the notes of an old deployment, whose draft and release hold the old text.
        old = {'headline': 'Old headline', 'bullets': [{'text': 'Old text.', 'sources': ['web:a']}], 'coverage': []}
        manifest = {'day': days[1], 'run_id': notes.REWRITTEN_THROUGH - 1, 'changes': [{'id': 'web:a'}]}
        other = {'day': days[0], 'run_id': notes.REWRITTEN_THROUGH, 'changes': []}
        published = [{'tag_name': f'deploy-{day}', 'draft': False, 'body': f'## {day}\n\n### Old headline\n\n- Old text.\n'} for day in days[:2]]
        def asset(tag, name):
            return {'candidate': old} if name == 'draft.json' else manifest if tag.endswith(days[1]) else other
        with tempfile.TemporaryDirectory() as directory, patch.object(notes, 'releases', return_value=published), patch.object(notes, 'asset', side_effect=asset):
            notes.feed(f'deploy-{days[1]}', Path(directory))
            text = (Path(directory) / 'changelog.md').read_text()
            self.assertEqual((Path(directory) / 'selected.md').read_text().strip(), history[days[1]].strip())
        self.assertNotRegex(text, 'Old (text|headline)')
        self.assertEqual(notes.re.findall(r'^## (.+)$', text, notes.re.M), days)

    def test_change_announced_by_an_earlier_same_day_entry_needs_no_second_bullet(self):
        # The day's second deployment lists the first one's changes again. A change its
        # entry already announced stays covered by the carried bullets, through any number
        # of deployments; a new player change still needs its own bullet.
        def deploy(run_id, earlier, new_ids):
            run, manifest, candidate = earlier
            release = {'tag_name': f'deploy-{run}', 'draft': False,
                       'body': notes.entry('2026-12-12', candidate)}
            def asset(tag, name):
                return manifest if name == 'manifest.json' else {'candidate': candidate}
            found = [{'id': i, 'title': i, 'revision': i, 'removed': False} for i in new_ids]
            deployment = {'frontend': 'f'*40, 'backend': 'f'*40, 'run_id': run_id, 'deployed_at': '2026-12-12T15:00:00Z', 'kind': 'full'}
            with patch.object(notes, 'releases', return_value=[release]), patch.object(notes, 'asset', side_effect=asset), \
                    patch.object(notes, 'changes', side_effect=lambda repo, before, after, label: [i for i in found if i['id'].startswith(label)]), \
                    patch.object(notes, 'pin', return_value='0'*40), patch.object(notes, 'present'), patch.object(notes, 'contains', return_value=False):
                return notes.collect(deployment, base={'day': '2026-12-11', 'frontend': 'a'*40, 'backend': 'a'*40})
        first = {'day': '2026-12-12', 'run_id': NEWER + 13, 'changes': [{'id': 'web:ui'}]}
        first_draft = {'headline': 'Day', 'bullets': [{'group': 'New', 'text': 'Choices show card faces.', 'sources': ['web:ui']},
                                                      {'group': 'Fixed', 'text': 'The table holds still.', 'sources': ['web:ui']}], 'coverage': []}
        second = deploy(NEWER + 14, (NEWER + 13, first, first_draft), ['web:ui', 'leyline:irma'])
        self.assertEqual([(i['id'], i.get('announced_in')) for i in second['changes'][:2]],
                         [('web:ui', ['carried:0', 'carried:1']), ('leyline:irma', None)])
        coverage = [{'id': i['id'], 'audience': 'player', 'fact': 'Fact.', 'reason': 'Visible.'} for i in second['changes']]
        carried_only = {'headline': 'Day', 'coverage': coverage,
                        'bullets': [{'group': 'New', 'text': 'Choices show card faces.', 'sources': ['carried:0']},
                                    {'group': 'Fixed', 'text': 'The table holds still.', 'sources': ['carried:1']}]}
        with self.assertRaisesRegex(ValueError, r"uncited player IDs: \['leyline:irma'\]$"):
            notes.validate_candidate(carried_only, second)
        complete = copy.deepcopy(carried_only)
        complete['bullets'].append({'group': 'Fixed', 'text': 'Irma no longer ends the game.', 'sources': ['leyline:irma']})
        notes.validate_candidate(complete, second)
        public, draft = notes.publication_snapshot(second, complete)
        notes.validate_candidate(draft['candidate'], public)
        # history.md reworded the entries up to REWRITTEN_THROUGH; their changes stay announced.
        manifest = {'day': '2026-12-12', 'run_id': notes.REWRITTEN_THROUGH, 'changes': [{'id': 'web:ui'}]}
        after = deploy(NEWER, (notes.REWRITTEN_THROUGH, manifest, first_draft), ['web:ui', 'leyline:irma'])
        carried_ids = [i['id'] for i in after['changes'] if i['id'].startswith('carried:')]
        self.assertEqual([i.get('announced_in') for i in after['changes'][:2]], [carried_ids, None])
        third = deploy(NEWER + 15, (NEWER + 14, public, draft['candidate']), ['web:ui', 'leyline:irma'])
        self.assertEqual([i.get('announced_in') for i in third['changes'][:2]], [['carried:0', 'carried:1'], ['carried:2']])

    def collect_second(self, body, candidate, manifest, found):
        """What a later deployment of the day collects."""
        deployment = {'frontend': 'f'*40, 'backend': 'f'*40, 'run_id': NEWER + 1, 'deployed_at': '2026-12-12T15:00:00Z', 'kind': 'full'}
        with patch.object(notes, 'releases', return_value=[{'tag_name': 'deploy-1', 'draft': False, 'body': body}]), \
                patch.object(notes, 'asset', side_effect=lambda tag, name: manifest if name == 'manifest.json' else {'candidate': candidate}), \
                patch.object(notes, 'changes', side_effect=lambda repo, before, after, label: [dict(i) for i in found if i['id'].startswith(label)]), \
                patch.object(notes, 'pin', return_value='0'*40), patch.object(notes, 'present'), patch.object(notes, 'contains', return_value=False):
            return notes.collect(deployment, base={'day': '2026-12-11', 'frontend': 'a'*40, 'backend': 'a'*40})

    def test_credit_is_added_after_drafting_and_survives_a_same_day_rewrite(self):
        text = 'one two three four five six seven eight nine ten eleven twelve'
        web = {'id': 'web:a', 'contributors': ['Outside-One'], 'removed': False, 'revision': 'a'}
        leyline = {'id': 'leyline:b', 'contributors': ['outside-one', 'Outside-Two']}
        manifest = {'day': '2026-12-12', 'run_id': NEWER, 'changes': [web, leyline]}
        candidate = {'headline': '', 'bullets': [{'group': 'New', 'text': text, 'sources': ['web:a', 'leyline:b']}],
                     'coverage': [{'id': i['id'], 'audience': 'player', 'fact': 'Fact.', 'reason': 'Visible.'}
                                  for i in manifest['changes']]}
        notes.validate_style(candidate, manifest)
        made_up = copy.deepcopy(candidate)
        made_up['bullets'][0]['text'] = 'Thanks to @made-up'
        with self.assertRaisesRegex(ValueError, 'credits are supplied by the publisher'):
            notes.validate_style(made_up, manifest)
        self.assertNotIn('Outside-One', str(notes.model_evidence(manifest)))
        public, draft = notes.publication_snapshot(manifest, candidate)
        body = notes.entry(manifest['day'], draft['candidate'], public['changes'])
        self.assertIn(f'- {text} by [@Outside-One](https://github.com/Outside-One), [@Outside-Two](https://github.com/Outside-Two)', body)

        second = self.collect_second(body, draft['candidate'], public, [web])
        self.assertEqual(second['changes'][0]['announced_in'], ['carried:0'])
        self.assertEqual(second['changes'][1]['title'], text)
        next_change = {'id': 'leyline:c', 'contributors': ['Outside-Three']}
        second['changes'].append(next_change)
        revised = {'headline': '', 'bullets': [{'group': 'New', 'text': 'Updated outcome', 'sources': ['carried:0', 'leyline:c']}],
                   'coverage': [{'id': i['id'], 'audience': 'player', 'fact': 'Fact.', 'reason': 'Visible.'}
                                for i in second['changes']]}
        notes.validate_candidate(revised, second)
        notes.validate_style(revised, second)
        second_public, second_draft = notes.publication_snapshot(second, revised)
        second_body = notes.entry(second['day'], second_draft['candidate'], second_public['changes'])
        self.assertIn('Updated outcome by [@Outside-One]', second_body)
        self.assertIn('[@Outside-Two]', second_body)
        self.assertIn('[@Outside-Three]', second_body)

    def test_identical_carried_copy_in_new_and_fixed_keeps_separate_credits(self):
        text = 'The deck is easier to read'
        groups = ['New', 'Fixed']
        manifest = {'day': '2026-12-12', 'run_id': NEWER, 'changes': [
            {'id': 'web:a', 'revision': 'a', 'removed': False},
            {'id': 'leyline:b', 'revision': 'b', 'removed': False},
            {'id': 'carried:0', 'group': 'New', 'title': text, 'contributors': ['New-Author']},
            {'id': 'carried:1', 'group': 'Fixed', 'title': text, 'contributors': ['Fix-Author']},
        ]}
        expected = [(group, f'{text} by [@{author}](https://github.com/{author})')
                    for group, author in zip(groups, ['New-Author', 'Fix-Author'])]
        for explicit in (True, False):
            with self.subTest(explicit=explicit):
                candidate = {'headline': '', 'bullets': [
                    {'group': group, 'text': text, 'sources': [source, f'carried:{i}'] if explicit else [source]}
                    for i, (group, source) in enumerate(zip(groups, ['web:a', 'leyline:b']))],
                    'coverage': [{'id': item['id'], 'audience': 'player', 'fact': 'Fact.', 'reason': 'Visible.'}
                                 for item in manifest['changes']]}
                notes.validate_candidate(candidate, manifest)
                notes.validate_style(candidate, manifest)
                public, draft = notes.publication_snapshot(manifest, candidate)
                body = notes.entry(manifest['day'], draft['candidate'], public['changes'])
                self.assertEqual(notes.parse_entry(body)[2], expected)
                later = self.collect_second(body, draft['candidate'], public, manifest['changes'][:2])
                self.assertEqual([item['announced_in'] for item in later['changes'][:2]], [['carried:0'], ['carried:1']])

    def test_consolidated_line_keeps_explicit_and_implicit_carried_credits(self):
        text = 'Deck cards stay under the pointer'
        manifest = {'day': '2026-12-12', 'run_id': NEWER, 'changes': [
            {'id': 'web:a', 'revision': 'a', 'removed': False, 'announced_in': ['carried:0']},
            {'id': 'web:b', 'revision': 'b', 'removed': False, 'announced_in': ['carried:1']},
            {'id': 'web:c'},
            {'id': 'carried:0', 'title': 'Deck cards stay visible', 'group': 'Fixed', 'contributors': ['Author-A']},
            {'id': 'carried:1', 'title': text, 'group': 'Fixed', 'contributors': ['Author-B']},
        ]}
        candidate = {'headline': '', 'bullets': [{'group': 'Fixed', 'text': text, 'sources': ['carried:0', 'web:c']}],
                     'coverage': [{'id': item['id'], 'audience': 'player', 'fact': 'Fact.', 'reason': 'Visible.'}
                                  for item in manifest['changes']]}
        notes.validate_candidate(candidate, manifest)
        notes.validate_style(candidate, manifest)
        public, draft = notes.publication_snapshot(manifest, candidate)
        body = notes.entry(manifest['day'], draft['candidate'], public['changes'])
        self.assertEqual(notes.parse_entry(body)[2], [('Fixed', f'{text} by [@Author-A](https://github.com/Author-A), '
                                                                '[@Author-B](https://github.com/Author-B)')])
        later = self.collect_second(body, draft['candidate'], public, manifest['changes'][:2])
        self.assertEqual([item['announced_in'] for item in later['changes'][:2]], [['carried:0'], ['carried:0']])
        candidate['bullets'][0]['group'] = 'New'
        with self.assertRaisesRegex(ValueError, 'missing carried IDs'):
            notes.validate_candidate(candidate, manifest)

    def test_feed_backfills_the_archived_draft_builder_fix_for_both_surfaces(self):
        old = {'day': '2026-12-25', 'run_id': NEWER}
        body = '## 2026-12-25\n\n#### Fixed\n\n- Draft deck builder: overlapping cards moved under the pointer\n- Unrelated fix\n'
        latest = {'day': '2026-12-26', 'run_id': NEWER + 1, 'changes': [{'id': 'web:a'}]}
        candidate = {'headline': '', 'bullets': [{'group': 'New', 'text': 'New update', 'sources': ['web:a']}],
                     'coverage': [{'id': 'web:a', 'audience': 'player', 'fact': 'Fact.', 'reason': 'Visible.'}]}
        release = {'tag_name': 'deploy-1', 'draft': False, 'body': body}
        author = {'user': {'login': 'frshbeetz', 'type': 'User'}}
        with tempfile.TemporaryDirectory() as directory, patch.object(notes, 'releases', return_value=[release]), \
                patch.object(notes, 'asset', side_effect=[latest, {'candidate': candidate}, old]), \
                patch.object(notes, 'api', return_value=author) as api:
            output = Path(directory)
            notes.feed('deploy-2', output)
            for name in ('whats-new.md', 'changelog.md'):
                published = (output / name).read_text()
                self.assertIn('under the pointer by [@frshbeetz](https://github.com/frshbeetz)', published)
                self.assertEqual(published.count('[@frshbeetz]'), 1)
            html = notes.changelog_html(published)
            self.assertIn('<span class="changelog-credit"> by <a href="https://github.com/frshbeetz"', html)
            self.assertNotIn('<a href="javascript:', notes.line_html('Unsafe by [@foo](javascript:alert(1))'))
            api.assert_called_once_with('repos/delebedev/forge-web/pulls/680')

    def test_a_line_taken_back_stays_away_from_the_days_later_entries(self):
        manifest = {'day': '2026-12-12', 'run_id': NEWER, 'changes': [
            {'id': 'web:a', 'contributors': ['Stays-Author']}, {'id': 'web:b'},
            {'id': 'web:c', 'announced_in': ['carried:0']}, {'id': 'web:d'},
            {'id': 'carried:0', 'title': 'Gone', 'group': 'Fixed', 'contributors': ['Gone-Author']}]}
        candidate = {'headline': '', 'bullets': [
            {'group': 'New', 'text': 'Stays', 'sources': ['web:a', 'web:b']}, {'group': 'Fixed', 'text': 'Untrue', 'sources': ['web:b']},
            {'group': 'Fixed', 'text': 'Gone', 'sources': ['carried:0']}],
            'coverage': [{'id': i, 'audience': a, 'fact': 'Fact.', 'reason': 'Reason.'} for i, a in (
                ('web:a', 'player'), ('web:b', 'player'), ('web:c', 'player'), ('web:d', 'uncertain'), ('carried:0', 'player'))]}
        notes.validate_candidate(candidate, manifest)
        public, corrected = notes.without_lines(manifest, candidate, ['Untrue', 'Gone'])
        self.assertEqual([bullet['text'] for bullet in corrected['bullets']], ['Stays'])
        self.assertIn('[@Stays-Author]', notes.entry(manifest['day'], corrected, public['changes']))
        self.assertNotIn('Gone-Author', str(public))
        self.assertEqual({row['id']: row['audience'] for row in corrected['coverage']},
                         {'web:a': 'player', 'web:b': 'player', 'web:c': 'internal', 'web:d': 'uncertain'})
        with self.assertRaisesRegex(ValueError, "Not a line of this entry: .'Typo'"):
            notes.without_lines(manifest, candidate, ['Typo'])
        found = [{'id': f'web:{i}', 'title': i, 'revision': i, 'removed': False} for i in 'abcde']
        def undecided(result):
            return [i['id'] for i in result['changes'] if 'internal' not in i and not i.get('announced_in')]
        # The unclear change is judged again and the new one for the first time; the one taken back is settled.
        after = self.collect_second(notes.entry('2026-12-12', corrected), corrected, public, found)
        self.assertEqual(undecided(after), ['web:d', 'web:e', 'carried:0'])
        self.assertIn('internal', next(i for i in after['changes'] if i['id'] == 'web:c'))
        # The same when somebody only edited the release body.
        after = self.collect_second('## 2026-12-12\n\n#### New\n\n- Stays\n', candidate, manifest, found)
        self.assertEqual(undecided(after), ['web:d', 'web:e', 'carried:0'])

    def test_leyline_changes_that_web_does_not_ship_are_internal(self):
        copilot, shared = 'engine/src/main/kotlin/leyline/copilot/Advice.kt', 'engine/src/main/kotlin/leyline/bridge/PlayerController.kt'
        for title, files, internal in (
                ('Cast the commander', [copilot, 'engine/src/test/kotlin/AdviceTest.kt', 'docs/copilot.md'], True),
                ('Copilot: stop repeating an action', [shared], True), ('fix(copilot): stop repeating an action', [shared], True),
                ('Removed deployed change: Copilot: advise', [shared], True), ('Seat players', ['app/src/main/kotlin/Host.kt'], True),
                ('Cast the commander', [copilot, shared], False), ('Update Forge', ['forge'], False),
                ('Rename the copilot: no', [shared], False), ('Move', ['a-new-folder/Rules.kt'], False), ('No files', [], False)):
            item = {'id': 'leyline:a', 'title': title, 'files': files}
            notes.mark_unreleased([item])
            self.assertEqual('internal' in item, internal, (title, files))
            # An earlier entry of the day that was unsure of it changes nothing.
            again = {'id': 'leyline:a', 'title': title, 'files': files}
            notes.mark_unreleased([], seen=[again])
            self.assertEqual(again, item)
        web = {'id': 'web:a', 'title': 'Guide', 'files': ['docs/guide.md']}
        notes.mark_unreleased([web])
        self.assertNotIn('internal', web)

    def test_a_fix_names_the_changes_of_its_own_release_that_it_mentions(self):
        def item(repo, number, text='', **more):
            label = 'web' if repo == 'forge-web' else 'leyline'
            return {'id': f'{label}:{number}', 'title': 'Title', 'pr': f'https://github.com/delebedev/{repo}/pull/{number}', 'description': text, **more}
        items = [item('forge-web', 1, 'Fixed later by #2.'),
                 item('forge-web', 2, 'Doubled since #1, see #1 and #99.'),
                 item('forge-web', 3, 'Needs https://github.com/delebedev/leyline/pull/7'),
                 item('forge-web', 4, 'Brings delebedev/leyline#7', files=['leyline']),
                 item('leyline', 7, 'For delebedev/forge-web#1; not leyline#1 or x/y#1.')]
        notes.mark_unreleased(items)
        self.assertEqual([i.get('same_release') for i in items], [None, ['web:1'], ['leyline:7'], None, ['web:1']])

    def test_a_fix_of_a_same_release_change_is_published_only_when_players_had_the_fault(self):
        # forge-web#660 (web:a) shipped the AI's card lists. #665 (web:b) left one out again, which had made turns slow.
        manifest = {'day': '2026-12-12', 'changes': [{'id': 'web:a'}, {'id': 'web:b', 'same_release': ['web:a']}]}
        coverage = notes.facts_schema(manifest['changes'])['json_schema']['schema']['properties']
        self.assertEqual(['fault_was_live' in coverage[i]['required'] for i in ('web:a', 'web:b')], [False, True])
        def error(group, verdict, *beside):
            row = {'id': 'web:b', 'audience': 'player', 'fact': 'Fact.', 'reason': 'Reason.', **verdict}
            try:
                notes.validate_style({'headline': '', 'bullets': [{'group': group, 'text': 'Decks: listed twice', 'sources': ['web:b', *beside]}],
                                      'coverage': [row]}, manifest)
            except ValueError as problem:
                return str(problem)
        self.assertIsNone(error('Fixed', {'fault_was_live': 'yes'}))
        self.assertIsNone(error('New', {'fault_was_live': 'no'}))
        for verdict in ({'fault_was_live': 'no'}, {'fault_was_live': 'none'}, {}):
            self.assertIn('web:b came with web:a', error('Fixed', verdict))
        # A change that fixes nothing may stand beside the fix.
        self.assertIsNone(error('Fixed', {'fault_was_live': 'none'}, 'web:other'))
        self.assertIn('web:b came with web:a', error('Fixed', {'fault_was_live': 'no'}, 'web:other'))
        # What the pair leaves behind is still announced.
        rows = [{'id': 'web:a', 'audience': 'player', 'fact': 'Fact.', 'reason': 'Reason.'},
                {'id': 'web:b', 'audience': 'internal', 'fact': 'Fact.', 'reason': 'Reason.', 'fault_was_live': 'no'}]
        lasting = {'headline': '', 'bullets': [{'group': 'New', 'text': 'AI: plays two-card combos', 'sources': ['web:a']}], 'coverage': rows}
        notes.validate_candidate(lasting, manifest)
        notes.validate_style(lasting, manifest)
        # A verdict left open is asked again in the day's next entry.
        rows[1] = {**rows[1], 'audience': 'uncertain'}
        public, draft = notes.publication_snapshot({**manifest, 'run_id': NEWER}, lasting)
        found = [{'id': i, 'title': i, 'revision': i, 'removed': False} for i in ('web:a', 'web:b')]
        after = self.collect_second(notes.entry('2026-12-12', lasting), draft['candidate'], public, found)
        self.assertEqual([i.get('same_release') for i in after['changes']], [None, ['web:a'], None])

    def test_a_change_taken_back_before_its_deployment_is_internal(self):
        with tempfile.TemporaryDirectory() as directory:
            def git(*args):
                return notes.run('git', '-c', 'user.name=T', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', *args, cwd=directory)
            def commit(text, title):
                (Path(directory) / 'file').write_text(text)
                git('add', '-A'); git('commit', '-qm', title)
                return git('rev-parse', 'HEAD')
            git('init', '-q')
            base = commit('one\n', 'Base')
            commit('two\n', 'Add'); commit('one\n', 'Take back')
            last = commit('three\n', 'Another')
            items = notes.changes(directory, base, last, 'web')
        notes.mark_unreleased(items)
        self.assertEqual(['internal' in item for item in items], [True, True, False])
        # When players already had the first one, taking it back is news.
        for item in items:
            item.pop('internal', None)
        notes.mark_unreleased(items[1:])
        self.assertFalse(any('internal' in item for item in items))
        # Taken back and brought again in one later deployment, it is not.
        again = [{**items[0], 'id': 'web:again'}, {**items[0], 'id': 'leyline:other'}]
        notes.mark_unreleased([items[1], *again])
        self.assertEqual(['internal' in item for item in (items[1], *again)], [True, True, False])

    def test_lines_are_taken_out_of_the_days_latest_run_only(self):
        manifest = {'day': '2026-12-12', 'run_id': NEWER, 'changes': [{'id': 'web:a'}]}
        candidate = {'headline': '', 'coverage': [{'id': 'web:a', 'audience': 'player', 'fact': 'Fact.', 'reason': 'Reason.'}],
                     'bullets': [{'group': 'New', 'text': text, 'sources': ['web:a']} for text in ('Stays', 'Untrue')]}
        def retract(*later):
            listed = [{'tag_name': f'deploy-{run}', 'draft': draft, 'name': day} for run, draft, day in ((NEWER, False, '2026-12-12'), *later)]
            with tempfile.TemporaryDirectory() as directory, patch.object(notes, 'releases', return_value=listed), \
                    patch.object(notes, 'asset', side_effect=lambda tag, name: manifest if name == 'manifest.json' else {'candidate': candidate}), \
                    patch.object(notes, 'gh') as gh:
                try:
                    notes.amend(f'deploy-{NEWER}', Path(directory), lambda *stored: notes.without_lines(*stored, ['Untrue']))
                    self.assertNotIn('Untrue', (Path(directory) / 'draft.md').read_text())
                finally:
                    self.calls = gh.call_count
        retract((NEWER + 1, False, '2026-12-13'), (NEWER - 1, False, '2026-12-12'))
        self.assertEqual(self.calls, 2)
        for draft, name in ((True, 'unpublished draft'), (False, 'published run')):
            with self.assertRaisesRegex(ValueError, f'later {name}: correct deploy-{NEWER + 1} '):
                retract((NEWER + 1, draft, '2026-12-12'))
            self.assertEqual(self.calls, 0)

    SIZED = {'day': '2026-12-12', 'run_id': NEWER, 'changes': [{'id': 'web:a'}]}

    def sized(self, *lines):
        return {'headline': '', 'coverage': [{'id': 'web:a', 'audience': 'player', 'fact': 'Fact.', 'reason': 'Reason.'}],
                'bullets': [{'group': group, 'text': text, 'sources': ['web:a'], **({'size': size} if size else {})}
                            for group, size, text in lines]}

    def test_at_most_three_highlights_and_a_bad_size_is_normal(self):
        candidate = self.sized(*(('New', 'big', f'Big {n}') for n in range(4)), ('Fixed', 'big', 'A fault'), ('New', None, 'None'),
                               ('New', 'huge', 'Unknown'), ('Fixed', 'small', 'Detail'))
        notes.arrange(candidate, self.SIZED)
        self.assertEqual([bullet['size'] for bullet in candidate['bullets']], ['big'] * 3 + ['normal'] * 4 + ['small'])
        notes.validate_candidate(candidate, self.SIZED)
        body = notes.entry('2026-12-12', candidate)
        self.assertEqual(notes.re.findall(r'^#### (.+)$', body, notes.re.M), ['Highlights', 'New', 'Fixed', 'More fixed'])

    def test_a_later_deployment_keeps_published_sizes_and_order(self):
        carried = [{'id': f'carried:{n}', 'title': f'Line {n}', 'group': 'New', 'size': size}
                   for n, size in enumerate(('big', 'big', 'big', 'small'))]
        candidate = self.sized(('New', 'big', 'Newer'), *(('New', 'normal', f'Line {n}') for n in (3, 1, 0, 2)))
        for bullet in candidate['bullets'][1:]:
            bullet['sources'] = [f"carried:{bullet['text'][-1]}"]
        candidate['bullets'][0]['sources'].append('carried:0')
        notes.arrange(candidate, {'changes': [{'id': 'web:a'}, *carried]})
        self.assertEqual([(bullet['text'], bullet['size']) for bullet in candidate['bullets']],
                         [('Line 0', 'big'), ('Line 1', 'big'), ('Line 2', 'big'), ('Line 3', 'small'), ('Newer', 'normal')])
        # Two new lines replace the first highlight: the other two published ones keep theirs.
        candidate = self.sized(('New', 'big', 'Newer'), ('New', 'big', 'Newest'), *(('New', 'normal', f'Line {n}') for n in (1, 2, 3)))
        for bullet in candidate['bullets']:
            bullet['sources'] = [f"carried:{bullet['text'][-1]}"] if bullet['text'].startswith('Line') else ['web:a', 'carried:0']
        notes.arrange(candidate, {'changes': [{'id': 'web:a'}, *carried]})
        self.assertEqual([(bullet['text'], bullet['size']) for bullet in candidate['bullets']],
                         [('Newer', 'big'), ('Newest', 'normal'), ('Line 1', 'big'), ('Line 2', 'big'), ('Line 3', 'small')])

    def test_a_later_deployment_reads_sizes_back_from_the_published_entry(self):
        lines = [('New', 'big', 'Top'), ('New', 'normal', 'Option'), ('Fixed', 'normal', 'Fault'), ('New', 'small', 'Look'), ('Fixed', 'small', 'Detail')]
        candidate = self.sized(*lines)
        manifest = {'day': '2026-12-12', 'run_id': NEWER, 'changes': [{'id': 'web:a'}]}
        body = notes.entry('2026-12-12', candidate)
        second = self.collect_second(body, candidate, manifest, [])
        carried = [item for item in second['changes'] if item['id'].startswith('carried:')]
        self.assertEqual([(item['group'], item['size'], item['title']) for item in carried], lines)
        again = self.sized(*((group, 'normal', text) for group, _, text in reversed(lines)))
        for bullet in again['bullets']:
            bullet['sources'] = [item['id'] for item in carried if item['title'] == bullet['text']]
        notes.arrange(again, second)
        self.assertEqual(notes.entry('2026-12-12', again), body)

    def test_a_draft_error_names_every_wrong_source(self):
        candidate = self.sized(('New', 'normal', 'Internal'), ('New', 'normal', 'Absent'))
        candidate['bullets'][0]['sources'], candidate['bullets'][1]['sources'] = ['web:b'], ['web:x']
        candidate['coverage'] = [{'id': i, 'audience': audience, 'fact': 'Fact.', 'reason': 'Reason.'}
                                 for i, audience in (('web:a', 'player'), ('web:b', 'internal'))]
        with self.assertRaisesRegex(ValueError, r"'Internal'.*'Absent'.*uncited player IDs: \['web:a'\]"):
            notes.validate_candidate(candidate, {'changes': [{'id': 'web:a'}, {'id': 'web:b'}]})

    def test_changes_that_link_one_issue_are_one_fix(self):
        items = [{'id': 'web:a', 'description': 'Closes delebedev/leyline#7'}, {'id': 'web:b', 'description': 'Like delebedev/leyline#7'},
                 {'id': 'web:c', 'description': 'Refs #7 <!-- Closes delebedev/leyline#7 -->'}, {'id': 'leyline:d', 'description': 'Refs #5, #7'}, {'id': 'leyline:e', 'description': None}]
        marked = notes.mark_same_fix(items)
        self.assertEqual({item['id'] for item in marked if item.get('same_fix')}, {'web:a', 'leyline:d'})
        places = [item['id'] for item in marked]
        self.assertEqual(abs(places.index('web:a') - places.index('leyline:d')), 1)
        self.assertEqual(len(places), 5)

    def test_a_published_line_is_reworded_resized_and_moved(self):
        candidate = self.sized(('New', 'normal', 'One'), ('New', 'normal', 'Two'), ('New', 'big', 'Top'), ('Fixed', None, 'Old'))
        def lines(**change):
            _, corrected = notes.corrected_line(self.SIZED, candidate, **change)
            return [(section, text) for section, text in notes.parse_entry(notes.entry('2026-12-12', corrected))[2]]
        self.assertEqual(lines(line='Two', text='Better'), [('Highlights', 'Top'), ('New', 'One'), ('New', 'Better'), ('Fixed', 'Old')])
        self.assertEqual(lines(line='Two', position=1), [('Highlights', 'Top'), ('New', 'Two'), ('New', 'One'), ('Fixed', 'Old')])
        self.assertEqual(lines(line='One', size='big', position=1), [('Highlights', 'One'), ('Highlights', 'Top'), ('New', 'Two'), ('Fixed', 'Old')])
        for change, error in (({'line': 'Absent', 'text': 'x'}, 'Not a line'), ({'line': 'One', 'position': 3}, '1 to 2'), ({'line': 'One', 'position': 0}, '1 to 2'),
                              ({'line': 'One', 'text': ''}, 'text'),
                              ({'line': 'Old', 'size': 'big'}, 'only a New line')):
            with self.assertRaisesRegex(ValueError, error):
                lines(**change)

    def test_small_lines_are_folded_unless_the_day_has_nothing_else(self):
        _, html = notes.changelog_day('## 2026-12-12\n\n#### Fixed\n\n- One\n\n#### More fixed\n\n- Two\n')
        self.assertIn('<li>One</li></ul><details class="changelog-more"><summary>Show more (1)</summary><h4>Fixed</h4>', html)
        self.assertNotIn('<details', notes.changelog_day('## 2026-12-12\n\n#### More fixed\n\n- Two\n')[1])

    FACT = {'web:b': {'audience': 'player', 'fact': 'Wasm runs **Ponder** for all.', 'reason': 'Visible.'}}
    LINE = {'group': 'New', 'size': 'normal', 'text': 'The Wasm engine runs on every device.', 'sources': ['carried:0', 'web:b']}

    def ask_model(self, *replies, manifest=None):
        """model_candidate against canned replies: (its result, the user message of each request)."""
        def response(reply):
            if isinstance(reply, Exception):
                return reply
            body = reply if isinstance(reply, dict) and 'choices' in reply else {'choices': [{'message': {'content': notes.json.dumps(reply)}}]}
            answer = MagicMock()
            answer.__enter__.return_value = io.BytesIO(notes.json.dumps(body).encode())
            return answer
        with patch.dict(notes.os.environ, {'OPEN_ROUTER_API_KEY': 'test'}), patch.object(notes, 'model_evidence', return_value={}), \
                patch.object(notes.urllib.request, 'urlopen', side_effect=[response(reply) for reply in replies]) as urlopen:
            result = notes.model_candidate(notes.MODEL, manifest or self.SUPERSEDED)
        self.assertEqual(urlopen.call_count, len(replies))
        return result, [notes.json.loads(call.args[0].data) for call in urlopen.call_args_list]

    def test_the_writer_sees_facts_and_no_evidence_or_internal_changes(self):
        manifest = {'day': '2026-12-12', 'changes': [
            {'id': 'web:b', 'title': 'Wasm', 'diff': 'secret diff'}, {'id': 'web:c', 'title': 'Logs'},
            {'id': 'web:z', 'title': 'Hidden', 'internal': 'Decided.', 'diff': 'x'}]}
        facts = {**self.FACT, 'web:c': {'audience': 'internal', 'fact': 'Logs more.', 'reason': 'Logs.'}}
        result, (first, second) = self.ask_model(facts, {'bullets': [{**self.LINE, 'sources': ['web:b']}], 'left_out': []}, manifest=manifest)
        self.assertEqual(set(first['response_format']['json_schema']['schema']['properties']), {'web:b', 'web:c'})
        packet = notes.json.loads(second['messages'][1]['content'])
        self.assertEqual(packet['changes'], [{'id': 'web:b', 'fact': 'Wasm runs **Ponder** for all.'}])
        self.assertEqual({row['id']: row['audience'] for row in result['candidate']['coverage']},
                         {'web:b': 'player', 'web:c': 'internal', 'web:z': 'internal'})

    def test_a_change_the_writer_leaves_out_is_internal_unless_a_contributor_made_it(self):
        manifest = {'day': '2026-12-12', 'changes': [{'id': 'web:b', 'title': 'Wasm'}]}
        silent = {'bullets': [], 'left_out': [{'id': 'web:b', 'reason': 'Too small.'}]}
        result, _ = self.ask_model(self.FACT, silent, manifest=manifest)
        self.assertEqual(result['candidate']['bullets'], [])
        self.assertEqual(result['candidate']['coverage'], [{'id': 'web:b', 'audience': 'internal', 'fact': self.FACT['web:b']['fact'], 'reason': 'Too small.'}])
        manifest['changes'][0]['contributors'] = ['someone']
        told = {'bullets': [{**self.LINE, 'sources': ['web:b']}], 'left_out': []}
        result, requests = self.ask_model(self.FACT, silent, told, manifest=manifest)
        self.assertIn('A contributed change gets a line', requests[-1]['messages'][-1]['content'])
        self.assertEqual(len(result['candidate']['bullets']), 1)

    def test_a_published_line_stays_unless_a_new_line_cites_it(self):
        manifest = {'day': '2026-12-12', 'changes': [{'id': 'web:b', 'title': 'Wasm'},
                    {'id': 'carried:0', 'title': 'Out **already**.', 'group': 'Fixed', 'size': 'small'}]}
        result, _ = self.ask_model(self.FACT, {'bullets': [{**self.LINE, 'sources': ['web:b']}], 'left_out': []}, manifest=manifest)
        self.assertIn({'group': 'Fixed', 'size': 'small', 'text': 'Out **already**.', 'sources': ['carried:0']}, result['candidate']['bullets'])
        result, _ = self.ask_model(self.FACT, {'bullets': [self.LINE], 'left_out': []}, manifest=manifest)
        self.assertEqual([bullet['text'] for bullet in result['candidate']['bullets']], [self.LINE['text']])

    def test_a_card_marked_in_the_facts_is_marked_in_the_line(self):
        self.assertEqual(notes.mark_cards("Sol Ring, **Sol Ring** and Sol Ringer; Fire // Ice's cost", {'Sol Ring', 'Fire // Ice', 'Ice'}),
                         "**Sol Ring**, **Sol Ring** and Sol Ringer; **Fire // Ice**'s cost")
        self.assertEqual(notes.mark_cards('Plain', set()), 'Plain')
        result, _ = self.ask_model(self.FACT, {'bullets': [{**self.LINE, 'text': 'Ponder works.'}], 'left_out': []})
        self.assertEqual(result['candidate']['bullets'][0]['text'], '**Ponder** works.')

    def test_a_published_line_repeated_without_its_id_appears_once(self):
        manifest = {'day': '2026-12-12', 'changes': [{'id': 'web:b', 'title': 'Wasm'},
                    {'id': 'carried:0', 'title': self.LINE['text'], 'group': 'New', 'size': 'normal'}]}
        result, _ = self.ask_model(self.FACT, {'bullets': [{**self.LINE, 'sources': ['web:b']}], 'left_out': []}, manifest=manifest)
        self.assertEqual([bullet['text'] for bullet in result['candidate']['bullets']], [self.LINE['text']])

    def test_nothing_is_asked_of_the_writer_without_a_player_change(self):
        internal = {'web:b': {**self.FACT['web:b'], 'audience': 'internal'}}
        for carried in ([], [{'id': 'carried:0', 'title': 'Out already.', 'group': 'New', 'size': 'normal'}]):
            result, _ = self.ask_model(internal, manifest={'day': '2026-12-12', 'changes': [{'id': 'web:b', 'title': 'Wasm'}, *carried]})
            self.assertEqual([bullet['text'] for bullet in result['candidate']['bullets']], [item['title'] for item in carried])

    def test_facts_the_writer_could_not_use_are_refused_in_the_facts_step(self):
        manifest = {'day': '2026-12-12', 'changes': [{'id': 'web:a', 'title': 'Wasm', 'internal': 'Decided.'},
                    {'id': 'web:b', 'title': 'Again', 'same_release': ['web:a'], 'contributors': ['someone']}]}
        told = {'bullets': [{**self.LINE, 'sources': ['web:b']}], 'left_out': []}
        def fact(**changed):
            return {'web:b': {**self.FACT['web:b'], 'fault_was_live': 'none', **changed}}
        for bad, expected in ((fact(fault_was_live='no'), 'players never saw'), (fact(fact='x' * 4001), 'under 4000 characters')):
            result, requests = self.ask_model(bad, fact(), told, manifest=manifest)
            self.assertIn(expected, requests[1]['messages'][-1]['content'])
            self.assertEqual(len(result['candidate']['bullets']), 1)
        # Insisting settles it as internal, so there is nothing to write.
        result, _ = self.ask_model(fact(fault_was_live='no'), fact(fault_was_live='no'), manifest=manifest)
        self.assertEqual(result['candidate']['bullets'], [])
        # A contributor's change that fixes nothing belongs under New, and the retry says so.
        result, requests = self.ask_model(fact(), {**told, 'bullets': [{**told['bullets'][0], 'group': 'Fixed'}]}, told, manifest=manifest)
        self.assertIn('tell what it brings under New', requests[-1]['messages'][-1]['content'])
        self.assertEqual(result['candidate']['bullets'][0]['group'], 'New')

    def test_many_changes_are_read_in_batches(self):
        ids = [f'web:{number}' for number in range(notes.FACT_BATCH + 1)]
        manifest = {'day': '2026-12-12', 'changes': [{'id': i, 'title': i} for i in ids]}
        seen = []
        def facts(model, manifest, batch):
            seen.append([item['id'] for item in batch])
            return [{'id': item['id'], **self.FACT['web:b']} for item in batch], []
        with patch.object(notes, 'ask_facts', side_effect=facts), patch.object(notes, 'ask_lines', side_effect=lambda model, manifest, rows: (rows, [])):
            result = notes.model_candidate('model', manifest)
        self.assertEqual(sorted(seen, key=len), [ids[notes.FACT_BATCH:], ids[:notes.FACT_BATCH]])
        self.assertEqual([row['id'] for row in result['candidate']], ids)

    def test_surrounding_whitespace_is_stripped_before_validation(self):
        candidate = self.superseding_candidate(['carried:0', 'web:b'])
        candidate['headline'] += '\n'
        candidate['bullets'][0]['text'] = '  ' + candidate['bullets'][0]['text'] + '\n'
        notes.validate_candidate(notes.normalize_candidate(candidate), self.SUPERSEDED)
        self.assertEqual(candidate['bullets'][0]['text'], 'The Wasm engine now runs on every device.')

    def test_a_refused_reply_is_retried_once_with_every_problem_named(self):
        good, bare = {'bullets': [self.LINE], 'left_out': []}, {**self.LINE, 'text': '**Ponder**'}
        title = {'web:b': {**self.FACT['web:b'], 'fact': 'Wasm engine for every device.'}}
        result, requests = self.ask_model(title, self.FACT, good)
        self.assertIn('the fact of web:b repeats its title', requests[1]['messages'][-1]['content'])
        self.assertEqual(result['candidate']['bullets'], [self.LINE])
        # A title that comes back twice is poor, but no reason to publish nothing.
        self.assertIn('candidate', self.ask_model(title, title, good)[0])
        # Every problem at once: the only retry cannot fix one it was not told about.
        both = {'bullets': [{**bare, 'sources': ['carried:0']}], 'left_out': []}
        _, requests = self.ask_model(self.FACT, both, good)
        self.assertRegex(requests[-1]['messages'][-1]['content'], r"uncited player IDs: \['web:b'\].*says nothing besides a card name")
        for bad, expected in (([], 'one JSON object, not a list'), ({'left_out': []}, "Malformed reply: KeyError 'bullets'"),
                              ({'bullets': [{'group': 'New', 'text': 'x'}], 'left_out': []}, "Malformed reply: KeyError 'sources'"),
                              ({'bullets': ['x'], 'left_out': []}, 'Malformed reply: TypeError'),
                              ({'bullets': [{**self.LINE, 'group': ''}], 'left_out': []}, 'has no group; use New or Fixed')):
            result, requests = self.ask_model(self.FACT, bad, good)
            self.assertIn(expected, requests[-1]['messages'][-1]['content'])
            self.assertEqual(result['candidate']['bullets'], [self.LINE])

    def test_a_failure_names_the_step_and_each_attempt(self):
        bare = {'bullets': [{**self.LINE, 'text': '**Ponder**'}], 'left_out': []}
        result, _ = self.ask_model(self.FACT, bare, bare)
        self.assertRegex(result['error'], r'^lines: attempt 1: .*besides a card name.*; attempt 2: .*besides a card name')
        self.assertEqual(result['raw_candidate'], bare)
        result, _ = self.ask_model(self.FACT, bare, OSError('connection reset'))
        self.assertRegex(result['error'], r'^lines: attempt 1: .*; attempt 2: connection reset$')

    def test_request_reasons_with_room_for_the_answer_and_names_a_starved_reply(self):
        starved, (payload,) = self.ask_model({'choices': [{'message': {'content': ''}, 'finish_reason': 'length'}]})
        self.assertEqual(payload['model'], 'deepseek/deepseek-v4.1-flash')
        self.assertEqual(payload['reasoning'], {'effort': 'medium'})
        self.assertEqual(payload['provider'], {'require_parameters': True})
        self.assertTrue(payload['response_format']['json_schema']['strict'])
        # Reasoning tokens count against max_tokens, so the budget must leave room for the JSON.
        self.assertGreaterEqual(payload['max_tokens'], 32000)
        self.assertEqual(starved['error'], 'facts: attempt 1: Empty reply (finish_reason length)')

    def test_an_example_is_added_to_the_taste_file_as_readable_text(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(notes, 'DATA', Path(directory)):
            path = Path(directory) / 'taste.json'
            path.write_text('[]')
            notes.remember({'kind': 'rewrite', 'text': 'Old', 'better': 'Café', 'reason': 'Clear.'})
            self.assertIn('Café', path.read_text())
            self.assertEqual(notes.json.loads(path.read_text())[0]['better'], 'Café')

    def test_preview_collects_the_day_once_and_numbers_its_runs(self):
        manifest = {'day': '2026-12-12', 'run_id': 7, 'frontend': 'f', 'backend': 'b', 'deployed_at': 'now', 'kind': 'full', 'changes': []}
        with tempfile.TemporaryDirectory() as directory, patch.object(notes, 'asset', return_value=manifest), \
                patch.object(notes, 'releases', return_value=[{'tag_name': 'deploy-7', 'body': '## 2026-12-12\n\n#### New\n\n- Line\n'}]), \
                patch.object(notes, 'collect', return_value=manifest) as collect, \
                patch.object(notes, 'generate', return_value={'seconds': 1, 'total_cost': 0}) as generate, patch('sys.stdout', new_callable=io.StringIO):
            output = Path(directory)
            generate.side_effect = lambda manifest, target, model: target.mkdir() or {'seconds': 1, 'total_cost': 0}
            notes.preview('deploy-7', output)
            notes.preview('deploy-7', output)
            self.assertEqual(sorted(path.name for path in output.glob('run-*')), ['run-1', 'run-2'])
            collect.assert_called_once()
            with self.assertRaisesRegex(ValueError, 'holds the evidence of deploy-7'):
                notes.preview('deploy-8', output)

    def test_refused_model_request_reports_only_the_replys_message(self):
        def refusal(body):
            return notes.urllib.error.HTTPError('https://openrouter.ai', 402, 'Payment Required', {}, io.BytesIO(body))
        def draft(body):
            with patch.dict(notes.os.environ, {'OPEN_ROUTER_API_KEY': 'test'}), patch.object(notes, 'model_evidence', return_value={}), \
                    patch.object(notes.urllib.request, 'urlopen', side_effect=[refusal(body)]) as urlopen:
                result = notes.model_candidate('model', self.SUPERSEDED)
            urlopen.assert_called_once()
            return result['error']
        status = 'facts: attempt 1: HTTP Error 402: Payment Required'
        body = {'error': {'message': 'You can only afford\n20000 tokens.', 'metadata': {'id': 'account-secret'}},
                'user_id': 'account-secret'}
        self.assertEqual(draft(notes.json.dumps(body).encode()), status + ': You can only afford 20000 tokens.')
        long = draft(notes.json.dumps({'error': {'message': 'x' * 5000}}).encode())
        self.assertEqual(long, status + ': ' + 'x' * notes.ERROR_MESSAGE_LIMIT)
        for body in (b'<html>account-secret</html>', b'', b'[]', b'{"error": "account-secret"}',
                     b'{"error": {"code": 402}}', b'{"error": {"message": null}}'):
            self.assertEqual(draft(body), status)

    def test_failed_read_is_tried_once_more_and_writes_are_not(self):
        def failure(stderr):
            return notes.subprocess.CalledProcessError(1, ['gh', 'api'], stderr=stderr)
        answer = notes.subprocess.CompletedProcess([], 0, stdout='{"ok": true}')
        with patch.object(notes.subprocess, 'run', side_effect=[failure('gh: (HTTP 502)\n')]), \
                patch.object(notes, 'run', return_value='{"ok": true}') as again, patch.object(notes.time, 'sleep') as sleep:
            self.assertEqual(notes.api('repos/x'), {'ok': True})
        again.assert_called_once_with('gh', 'api', 'repos/x')
        sleep.assert_called_once_with(notes.READ_RETRY_PAUSE)
        with patch.object(notes.subprocess, 'run', return_value=answer), patch.object(notes.time, 'sleep') as sleep:
            self.assertEqual(notes.api('repos/x'), {'ok': True})
        sleep.assert_not_called()
        # The second try does not capture stderr, so gh writes its reason into the log.
        with patch.object(notes.subprocess, 'run', side_effect=failure('gh: (HTTP 502)\n')), \
                patch.object(notes.subprocess, 'check_output', side_effect=failure(None)) as second, \
                patch.object(notes.time, 'sleep'), self.assertRaises(notes.subprocess.CalledProcessError):
            notes.api('repos/x')
        second.assert_called_once()
        self.assertNotIn('stderr', second.call_args.kwargs)
        # A missing tag is an answer: one read, no pause, then one create that is not repeated.
        with patch.object(notes.subprocess, 'run', side_effect=failure('gh: Not Found (HTTP 404)\n')) as read, \
                patch.object(notes, 'run', side_effect=failure(None)) as write, patch.object(notes.time, 'sleep') as sleep, \
                patch('sys.stderr', new_callable=io.StringIO), self.assertRaises(notes.subprocess.CalledProcessError):
            notes.ensure_tag('deploy-9', 'a' * 40)
        read.assert_called_once()
        write.assert_called_once()
        sleep.assert_not_called()

    def test_patch_equivalent_merge_is_not_announced_twice(self):
        with tempfile.TemporaryDirectory() as directory:
            repo = Path(directory)
            def git(*args):
                return notes.run('git', *args, cwd=repo)
            git('init', '-q'); git('config', 'user.email', 'test@example.com'); git('config', 'user.name', 'Test')
            file = repo / 'game.txt'
            file.write_text('base\n'); git('add', '.'); git('commit', '-qm', 'Base')
            base = git('rev-parse', 'HEAD')
            file.write_text('base\nland fix\n'); git('commit', '-qam', 'Deployed land fix')
            deployed = git('rev-parse', 'HEAD')
            git('checkout', '-q', '--detach', base)
            file.write_text('base\nland fix\n'); git('commit', '-qam', 'Merged land fix')
            file.write_text('base\nland fix\ntreasure fix\n'); git('commit', '-qam', 'Treasure fix')
            items = notes.changes(repo, deployed, git('rev-parse', 'HEAD'), 'leyline')
            self.assertEqual([item['title'] for item in items], ['Treasure fix'])
            git('tag', 'deployed', deployed)
            with tempfile.TemporaryDirectory() as shallow_directory:
                notes.run('git', 'clone', '-q', '--depth=1', '--no-local', repo.as_uri(), shallow_directory)
                shallow = Path(shallow_directory)
                self.assertEqual(notes.run('git', 'rev-parse', '--is-shallow-repository', cwd=shallow), 'true')
                items = notes.changes(shallow, deployed, git('rev-parse', 'HEAD'), 'leyline')
                self.assertEqual([item['title'] for item in items], ['Treasure fix'])

    def test_merged_pull_request_is_one_change_with_its_whole_diff(self):
        with tempfile.TemporaryDirectory() as directory:
            repo = Path(directory)
            def git(*args):
                return notes.run('git', *args, cwd=repo)
            git('init', '-q', '-b', 'main'); git('config', 'user.email', 'test@example.com'); git('config', 'user.name', 'Test')
            file = repo / 'game.txt'
            file.write_text('base\n'); git('add', '.'); git('commit', '-qm', 'Base')
            base = git('rev-parse', 'HEAD')
            git('checkout', '-qb', 'docs')
            for step in range(3):
                (repo / f'doc{step}.md').write_text(f'{step}\n'); git('add', '.'); git('commit', '-qm', f'Docs step {step}')
            git('checkout', '-q', 'main')
            file.write_text('base\nland fix\n'); git('commit', '-qam', 'Land fix (#7)')
            git('merge', '-q', '--no-ff', 'docs', '-m', 'Merge pull request #8 from owner/docs')
            pulls = {
                '7': {'html_url': 'pull/7', 'body': 'Fix.\r\n\r\nContributor-PR: delebedev/forge-web#999999\r\n'
                                                 'Contributor-PR: delebedev/forge-web#736\r\n',
                      'user': {'login': 'delebedev', 'type': 'User'}},
                '8': {'html_url': 'pull/8', 'title': 'Explain docs', 'body': 'Docs.',
                      'user': {'login': 'dependabot[bot]', 'type': 'Bot'}},
                '736': {'user': {'login': 'frshbeetz', 'type': 'User'}},
            }
            def fetch_pull(url):
                number = url.rsplit('/', 1)[1]
                if number == '999999':
                    raise notes.subprocess.CalledProcessError(1, 'gh api', stderr='HTTP 404')
                return pulls[number]
            for label, owner in [('leyline', 'delebedev/leyline'), ('web', notes.REPO)]:
                with patch.object(notes, 'api', side_effect=fetch_pull) as api, patch('sys.stderr', new_callable=io.StringIO) as log:
                    items = notes.changes(repo, base, git('rev-parse', 'HEAD'), label)
                    self.assertEqual([call.args[0] for call in api.call_args_list],
                                     [f'repos/{owner}/pulls/7', 'repos/delebedev/forge-web/pulls/999999',
                                      'repos/delebedev/forge-web/pulls/736', f'repos/{owner}/pulls/8'])
                    self.assertIn('could not read contributor credit from delebedev/forge-web#999999; skipping it', log.getvalue())
                self.assertEqual(items[0]['contributors'], ['frshbeetz'])
                self.assertEqual(items[0]['description'].strip(), 'Fix.')
                self.assertNotIn('contributors', items[1])
            self.assertEqual(notes.pull_metadata(pulls['736'])[1], ['frshbeetz'])
        self.assertEqual([item['title'] for item in items], ['Land fix (#7)', 'Explain docs (#8)'])
        self.assertEqual(items[1]['files'], ['doc0.md', 'doc1.md', 'doc2.md'])
        self.assertIn('+2', items[1]['diff'])

    def test_only_final_unfenced_contributor_trailers_are_read(self):
        line = 'Contributor-PR: delebedev/forge-web#736'
        pr = {'user': {'login': 'delebedev', 'type': 'User'}}
        with patch.object(notes, 'api') as api:
            for body in (f'```md\n{line}\n```', f'~~~~\n\n{line}', f'````\n```\n\n{line}',
                         f'{line}\n\nMore prose', f'Prose\n{line}', f'    {line}', f'> {line}', 'Refs #736'):
                with self.subTest(body=body):
                    self.assertEqual(notes.pull_metadata({**pr, 'body': body}), (body, []))
            api.assert_not_called()
            api.return_value = {'user': {'login': 'frshbeetz', 'type': 'User'}}
            example = '```md\nContributor-PR: delebedev/forge-web#999999\n```'
            self.assertEqual(notes.pull_metadata({**pr, 'body': f'{example}\n\n{line}'}), (example, ['frshbeetz']))
            api.assert_called_once_with('repos/delebedev/forge-web/pulls/736')

    def test_oversized_backlog_drafts_every_change_with_shorter_excerpts(self):
        manifest = {'day': '2026-11-26', 'changes': [
            {'id': f'leyline:{index}', 'title': f'Change {index}', 'files': ['a.kt'],
             'description': 'd' * 6000, 'diff': 'x' * 24000, 'diff_truncated': False}
            for index in range(120)]}
        candidate = {'headline': 'No player changes', 'bullets': [], 'coverage': [
            {'id': item['id'], 'audience': 'internal', 'fact': 'Internal change.', 'reason': 'No player effect.'}
            for item in manifest['changes']]}
        with tempfile.TemporaryDirectory() as directory, patch.object(notes, 'model_candidate', return_value={'candidate': candidate}) as model:
            notes.generate(manifest, Path(directory))
            model.assert_called_once()
            evidence = notes.json.loads((Path(directory) / 'model-evidence.json').read_text())
        self.assertLessEqual(len(notes.json.dumps(evidence)), notes.EVIDENCE_BUDGET)
        self.assertEqual([item['id'] for item in evidence['changes']], [item['id'] for item in manifest['changes']])
        self.assertTrue(all(item['diff'] and item['diff_truncated'] and item['description_truncated'] for item in evidence['changes']))

    def test_redeploy_without_changes_spends_nothing(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(notes, 'model_candidate', side_effect=AssertionError('Model should not run')):
            result = notes.generate({'day': '2026-10-01', 'changes': []}, Path(directory))
            self.assertEqual(result['total_cost'], 0)
            self.assertFalse(result['candidate']['bullets'])
            carried = {'day': '2026-09-30', 'carried_headline': 'Already shipped',
                       'changes': [{'id': 'carried:0', 'title': 'Existing approved fix.', 'group': 'Fixed'}]}
            result = notes.generate(carried, Path(directory))
            self.assertEqual(result['total_cost'], 0)
            notes.validate_candidate(result['candidate'], carried)

    def test_failed_draft_cannot_be_published(self):
        manifest = {'day': '2026-10-01', 'changes': [{'id': 'web:a'}]}
        rejected = {'error': 'attempt 1: Missing coverage', 'attempts': [{'error': 'Missing coverage'}],
                    'raw_candidate': {'headline': 'Rejected headline'}}
        with tempfile.TemporaryDirectory() as directory, patch.object(notes, 'model_candidate', return_value=rejected), \
                patch('sys.stdout', new_callable=io.StringIO) as log:
            output = Path(directory)
            with self.assertRaisesRegex(ValueError, 'Missing coverage'):
                notes.generate(manifest, output)
            self.assertIn('"Missing coverage"', log.getvalue())
            self.assertIn('Rejected headline', log.getvalue())
            self.assertTrue((output / 'draft.json').exists())
            self.assertFalse((output / 'draft.md').exists())

    def test_budget_applies_to_model_input_not_archived_diffs(self):
        manifest = {'day': '2026-10-02', 'changes': [
            {'id': f'web:{index}', 'diff': 'x' * 24000, 'diff_truncated': False}
            for index in range(26)]}
        candidate = {'headline': 'No player changes', 'bullets': [], 'coverage': [
            {'id': item['id'], 'audience': 'internal', 'fact': 'Internal change.', 'reason': 'No player effect.'}
            for item in manifest['changes']]}
        with tempfile.TemporaryDirectory() as directory, patch.object(notes, 'model_candidate', return_value={'candidate': candidate}) as model:
            notes.generate(manifest, Path(directory))
            model.assert_called_once()
            model.reset_mock()
            manifest['changes'][0]['files'] = ['x' * 600000]
            with self.assertRaisesRegex(ValueError, 'Evidence exceeds draft budget'):
                notes.generate(manifest, Path(directory))
            model.assert_not_called()

    def test_automatic_retry_reuses_generated_copy(self):
        deployment = {'frontend': 'a'*40, 'run_id': 20}
        run_info = {'conclusion': 'success', 'head_branch': 'main', 'path': '.github/workflows/publish-web.yml', 'head_sha': 'a'*40}
        published = {'tag_name': 'deploy-20', 'draft': False, 'body': 'Already published copy'}
        with tempfile.TemporaryDirectory() as directory, patch.object(notes, 'api', return_value=run_info), patch.object(notes, 'releases', return_value=[published]), patch.object(notes, 'generate', side_effect=AssertionError('No regeneration')):
            output = Path(directory)
            notes.draft(deployment, output, reuse_existing=True)
            self.assertEqual((output / 'draft.md').read_text(), published['body'])
            with self.assertRaisesRegex(ValueError, 'immutable'):
                notes.draft(deployment, output)
            published['draft'] = True
            notes.draft(deployment, output, reuse_existing=True)
            self.assertEqual((output / 'draft.md').read_text(), published['body'])

    def test_public_snapshot_excludes_source_descriptions_diffs_and_model_diagnostics(self):
        manifest = {'schema': 1, 'day': '2026-10-16', 'frontend': 'a'*40, 'backend': 'b'*40,
                    'run_id': 20, 'kind': 'web', 'deployed_at': '2026-10-16T12:00:00Z',
                    'baseline': {'frontend': 'c'*40, 'private': 'private reference'},
                     'changes': [{'id': 'web:abcd1234', 'title': 'Private title', 'description': 'Private reference',
                                  'diff': 'Private diff', 'contributors': ['Private-Internal']},
                                 {'id': 'leyline:abcd', 'contributors': ['Private-Uncertain']},
                                 {'id': 'web:shipped', 'contributors': ['Shipped-Author']},
                                 {'id': 'carried:0', 'group': 'New', 'title': 'Already public outcome',
                                  'contributors': ['Carried-Author']}],
                     'private': 'Private reference'}
        candidate = {'headline': 'Clearer gameplay', 'bullets': [{'group': 'New', 'text': 'Already public outcome',
                                                                 'sources': ['web:shipped'], 'internal_explanation': 'Private bullet sentinel'}],
                     'coverage': [{'id': 'web:abcd1234', 'audience': 'internal', 'fact': 'Private fact', 'reason': 'Private reason'},
                                  {'id': 'leyline:abcd', 'audience': 'uncertain', 'fact': 'Private fact', 'reason': 'Private reason'},
                                  {'id': 'web:shipped', 'audience': 'player', 'fact': 'Public outcome', 'reason': 'Visible'},
                                  {'id': 'carried:0', 'audience': 'player', 'fact': 'Public outcome', 'reason': 'Retained'}]}
        notes.validate_candidate(candidate, manifest)
        public, draft = notes.publication_snapshot(manifest, candidate)
        notes.validate_candidate(draft['candidate'], public)
        self.assertEqual(public['changes'], [{'id': 'web:abcd1234'}, {'id': 'leyline:abcd'},
                                             {'id': 'web:shipped', 'contributors': ['Shipped-Author']},
                                             {'id': 'carried:0', 'group': 'New', 'title': 'Already public outcome',
                                              'contributors': ['Carried-Author']}])
        self.assertIn('by [@Shipped-Author](https://github.com/Shipped-Author), [@Carried-Author]',
                      notes.entry(manifest['day'], draft['candidate'], public['changes']))
        self.assertNotIn('Private', str((public, draft)))
        self.assertNotIn('private', str((public, draft)))
        self.assertEqual(set(draft), {'candidate'})
        self.assertEqual(public['frontend'], manifest['frontend'])
        self.assertEqual(public['baseline'], {'frontend': 'c'*40})

    def test_internal_only_release_leaves_public_feed_unchanged(self):
        manifest = {'changes': [{'id': 'web:a'}]}
        candidate = {'headline': 'No player changes', 'bullets': [], 'coverage': [{'id': 'web:a', 'audience': 'internal', 'fact': 'CI changed.', 'reason': 'No player effect.'}]}
        with tempfile.TemporaryDirectory() as directory, patch.object(notes, 'asset', side_effect=lambda tag, name: manifest if name == 'manifest.json' else {'candidate': candidate}):
            output = Path(directory)
            notes.feed('deploy-20', output)
            self.assertFalse((output / 'whats-new.md').exists())

    def test_inventory_uses_backend_pin_and_london_date(self):
        deployment = {'frontend': 'f'*40, 'backend': 'b'*40, 'run_id': 30,
                      'deployed_at': '2026-09-30T23:30:00Z', 'kind': 'web'}
        baseline = {'day': '2026-09-29', 'frontend': 'a'*40, 'backend': 'c'*40}
        calls = []
        def changes(repo, before, after, label):
            calls.append((label, before, after))
            return [{'id': label + ':' + after, 'revision': after, 'removed': False}]
        with patch.object(notes, 'releases', return_value=[]), patch.object(notes, 'changes', side_effect=changes), \
                patch.object(notes, 'pin', side_effect=lambda sha: sha), patch.object(notes, 'present'), patch.object(notes, 'contains', return_value=False):
            manifest = notes.collect(deployment, base=baseline)
        self.assertEqual(manifest['day'], '2026-10-01')
        self.assertIn(('leyline', 'c'*40, 'b'*40), calls)
        self.assertIn(('leyline', 'a'*40, 'f'*40), calls)
        self.assertEqual({label for label, _, _ in calls}, {'web', 'leyline'})
        self.assertEqual(len({item['id'] for item in manifest['changes']}), len(manifest['changes']))

    def test_full_release_after_frontend_only_release_announces_only_new_changes(self):
        # Release 1 ships web A on both sides; release 2 ships web B (which bumps Leyline
        # to L1) on the frontend only; release 3 ships web C (Leyline L2) on both sides.
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / 'leyline').mkdir()
            def commit(repo, title):
                with (repo / 'log.txt').open('a') as log:
                    log.write(title + '\n')
                notes.run('git', 'add', 'log.txt', cwd=repo); notes.run('git', 'commit', '-qm', title, cwd=repo)
                return notes.run('git', 'rev-parse', 'HEAD', cwd=repo)
            for repo in (root, root / 'leyline'):
                notes.run('git', 'init', '-q', cwd=repo)
                notes.run('git', 'config', 'user.email', 'test@example.com', cwd=repo); notes.run('git', 'config', 'user.name', 'Test', cwd=repo)
            l0, l1, l2 = (commit(root / 'leyline', title) for title in ('Engine base', 'Sideboard fix', 'Treasure fix'))
            a, b, c = (commit(root, title) for title in ('Web base', 'Commander tax marks', 'Prompt wording'))
            pins = {a: l0, b: l1, c: l2}
            def titles(before, after):
                baseline = {'day': '2026-12-11', 'frontend': before[0], 'backend': before[1]}
                deployment = {'frontend': after[0], 'backend': after[1], 'run_id': 3, 'deployed_at': '2026-12-12T13:00:00Z', 'kind': 'full'}
                with patch.object(notes, 'ROOT', root), patch.object(notes, 'releases', return_value=[]), patch.object(notes, 'pin', side_effect=pins.get):
                    return [item['title'] for item in notes.collect(deployment, base=baseline)['changes']]
            self.assertEqual(titles((b, a), (c, c)), ['Prompt wording', 'Treasure fix'])
            # A rollback one side still ships is not a removal; a rollback on both sides is.
            self.assertEqual(titles((b, a), (a, b)), [])
            self.assertEqual(titles((b, a), (a, a)), ['Removed deployed change: Commander tax marks', 'Removed deployed change: Sideboard fix'])

    def test_the_lines_of_the_last_week_inform_the_next_day(self):
        previous = {'day': '2026-10-01', 'frontend': 'a'*40, 'backend': 'a'*40, 'run_id': NEWER,
                    'changes': [{'id': 'web:old', 'title': 'Yesterday only'}], 'baseline': {'changes': ['Older history']}}
        release = {'tag_name': 'deploy-40', 'draft': False, 'body': '## 2026-10-01\n\n### Easier deck choices\n\n- A fix.'}
        deployment = {'frontend': 'b'*40, 'backend': 'b'*40, 'run_id': 50, 'deployed_at': '2026-10-02T10:00:00Z', 'kind': 'full'}
        with patch.object(notes, 'releases', return_value=[release]), patch.object(notes, 'asset', return_value=previous), patch.object(notes, 'changes', return_value=[]), patch.object(notes, 'pin', return_value='0'*40):
            manifest = notes.collect(deployment)
        # history.md holds the older days: those within the week are told too, no later or earlier ones.
        self.assertEqual(manifest['published_lines'].pop('2026-10-01'), ['A fix.'])
        self.assertTrue(manifest['published_lines'])
        self.assertTrue(all('2026-09-25' <= day < '2026-10-01' for day in manifest['published_lines']))
        self.assertEqual(manifest['baseline'], {key: previous[key] for key in ('day', 'frontend', 'backend', 'run_id')})

    def test_same_day_replaces_entry_and_newer_publication_blocks_stale_draft(self):
        manifest = {'day': '2026-09-30', 'run_id': NEWER + 20, 'changes': [{'id': 'web:a'}]}
        candidate = {'headline': 'Two fixes', 'bullets': [{'group': 'Fixed', 'text': 'Both fixes are available.', 'sources': ['web:a']}],
                     'coverage': [{'id': 'web:a', 'audience': 'player', 'fact': 'Two fixes.', 'reason': 'Visible.'}]}
        published = [{'tag_name': 'deploy-10', 'draft': False, 'body': '## 2026-09-30\n- Earlier fix.'}]
        def asset(tag, name):
            if name == 'draft.json':
                return {'candidate': candidate}
            return manifest if tag == 'deploy-20' else {**manifest, 'run_id': NEWER + 10}
        with tempfile.TemporaryDirectory() as directory, patch.object(notes, 'releases', return_value=published), patch.object(notes, 'asset', side_effect=asset):
            output = Path(directory)
            notes.feed('deploy-20', output)
            feed = (output / 'whats-new.md').read_text()
            self.assertEqual(feed.count('## 2026-09-30'), 1)
            self.assertIn('Both fixes', feed)
            self.assertIn('## 2026-09-28', feed)
            manifest['run_id'] = NEWER + 5
            with self.assertRaises(ValueError):
                notes.feed('deploy-20', output)

    def test_oversized_history_drops_the_oldest_days_and_names_them(self):
        manifest = {'day': '2026-12-29', 'run_id': NEWER + 99, 'changes': [{'id': 'web:a'}]}
        candidate = {'headline': 'Newest', 'bullets': [{'group': 'Fixed', 'text': 'Newest fix.', 'sources': ['web:a']}],
                     'coverage': [{'id': 'web:a', 'audience': 'player', 'fact': 'Fix.', 'reason': 'Visible.'}]}
        # 10,000 characters but 30,000 bytes a day: two fit the limit, though all would by characters.
        published = [{'tag_name': f'deploy-{day}', 'draft': False, 'body': f'## 2026-12-{day}\n\n- {"’" * 10000}'}
                     for day in (26, 27, 28)]
        def asset(tag, name):
            if name == 'draft.json':
                return {'candidate': candidate}
            return manifest if tag == 'deploy-99' else {'day': f'2026-12-{tag[-2:]}', 'run_id': NEWER + int(tag[-2:])}
        with tempfile.TemporaryDirectory() as directory, patch.object(notes, 'releases', return_value=published), \
                patch.object(notes, 'asset', side_effect=asset), patch('sys.stdout', new_callable=io.StringIO) as log:
            notes.feed('deploy-99', Path(directory))
            feed = (Path(directory) / 'whats-new.md').read_bytes()
            page = Path(directory) / 'changelog-entries.html'
            notes.changelog(Path(directory) / 'changelog.md', Path('/dev/null'), page)
            days = notes.DAY_ID.findall(page.read_text())
        self.assertLessEqual(len(feed), 65536)
        self.assertEqual(notes.re.findall(r'^## (.+)$', feed.decode(), notes.re.M), ['2026-12-29', '2026-12-28', '2026-12-27'])
        self.assertIn('Left out of the feed to fit 65536 bytes: 2026-12-26, 2026-12-24', log.getvalue())
        # The changelog page keeps the days the feed left out, down to the first in history.md.
        self.assertEqual(days[:5], ['2026-12-29', '2026-12-28', '2026-12-27', '2026-12-26', '2026-12-24'])
        self.assertEqual(days[-1], notes.re.findall(r'^## (.+)$', (notes.DATA / 'history.md').read_text(), notes.re.M)[-1])

    FIXTURES = Path(__file__).resolve().parents[2] / 'client/tools/fixtures'

    def test_changelog_entries_match_the_page_check_fixture(self):
        # `bun run seo:check` reads the same file, so the page and this renderer cannot drift apart.
        self.assertEqual(notes.changelog_html((self.FIXTURES / 'changelog.md').read_text()),
                         (self.FIXTURES / 'changelog-entries.html').read_text())

    def test_changelog_adds_a_day_and_refuses_to_lose_one(self):
        with tempfile.TemporaryDirectory() as directory:
            source, current, output = (Path(directory) / name for name in ('changelog.md', 'current.html', 'next.html'))
            current.write_text('<main>' + notes.changelog_html('## 2026-12-01\n- Old\n') + '</main>')
            source.write_text('## 2026-12-02\n- New\n\n## 2026-12-01\n- Old\n')
            notes.changelog(source, current, output)
            self.assertEqual(notes.DAY_ID.findall(output.read_text()), ['2026-12-02', '2026-12-01'])
            output.unlink()
            source.write_text('## 2026-12-02\n- New\n')
            with self.assertRaisesRegex(ValueError, 'would lose published days: 2026-12-01'):
                notes.changelog(source, current, output)
            self.assertFalse(output.exists())

    def test_release_tag_is_created_as_a_ref_before_the_release(self):
        sha = 'a' * 40
        missing = notes.subprocess.CalledProcessError(1, ['gh', 'api'])
        with patch.object(notes, 'api', side_effect=missing), patch.object(notes, 'run') as run:
            notes.ensure_tag('deploy-9', sha)
        run.assert_called_once_with('gh', 'api', '--method', 'POST', f'repos/{notes.REPO}/git/refs',
                                    '-f', 'ref=refs/tags/deploy-9', '-f', f'sha={sha}')
        with patch.object(notes, 'api', return_value={'object': {'sha': sha}}), patch.object(notes, 'run') as run:
            notes.ensure_tag('deploy-9', sha)
        run.assert_not_called()
        with patch.object(notes, 'api', return_value={'object': {'sha': 'b' * 40}}), self.assertRaises(ValueError):
            notes.ensure_tag('deploy-9', sha)

    def test_draft_rejects_unknown_deployment_fields(self):
        deployment = {'frontend': 'a'*40, 'backend': 'a'*40, 'run_id': 60, 'kind': 'full',
                      'deployed_at': '2026-12-07T15:04:00Z'}
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'deployment.json'
            for fields, accepted in ((deployment, True), ({**deployment, 'wasm_share': 30}, False),
                                     ({**deployment, 'extra': 1}, False)):
                path.write_text(notes.json.dumps(fields))
                argv = ['release_notes.py', 'draft', '--deployment', str(path), '--output', tmp]
                with patch('sys.argv', argv), patch.object(notes, 'draft') as draft:
                    if accepted:
                        notes.main()
                        draft.assert_called_once()
                    else:
                        with self.assertRaisesRegex(ValueError, 'Unexpected deployment fields'):
                            notes.main()


if __name__ == '__main__':
    unittest.main()
