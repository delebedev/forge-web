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


class ReleaseNotesTest(unittest.TestCase):
    def test_evidence_coverage_and_carry_forward(self):
        manifest = {'changes': [{'id': 'web:a'}, {'id': 'carried:0', 'title': 'Earlier fix remains available.'}]}
        candidate = {'headline': 'Clearer cards', 'bullets': [{'text': 'Earlier fix remains available.', 'sources': ['carried:0']}],
                     'coverage': [{'id': 'web:a', 'audience': 'internal', 'fact': 'CI changed.', 'reason': 'No player effect.'},
                                  {'id': 'carried:0', 'audience': 'player', 'fact': 'Earlier fix.', 'reason': 'Already approved.'}]}
        notes.validate_candidate(candidate, manifest)
        for mutate in (lambda c: c['coverage'].pop(), lambda c: c['coverage'][0].update(id='invented'),
                       lambda c: c['bullets'].clear(), lambda c: c['bullets'][0].update(sources=['web:a'])):
            invalid = copy.deepcopy(candidate); mutate(invalid)
            with self.assertRaises(ValueError):
                notes.validate_candidate(invalid, manifest)

    SUPERSEDED = {'changes': [{'id': 'web:b', 'title': 'Wasm engine for every device'},
                              {'id': 'carried:0', 'title': 'The Wasm engine runs for a share of desktop browsers.'}]}

    def superseding_candidate(self, sources):
        return {'headline': 'Faster engine everywhere',
                'bullets': [{'text': 'The Wasm engine now runs on every device.', 'sources': sources}],
                'coverage': [{'id': 'web:b', 'audience': 'player', 'fact': 'Wasm for all.', 'reason': 'Visible.'},
                             {'id': 'carried:0', 'audience': 'player', 'fact': 'Partial rollout.', 'reason': 'Superseded by web:b.'}]}

    def test_superseded_carried_bullet_may_be_rewritten_when_it_cites_the_carried_id(self):
        notes.validate_candidate(self.superseding_candidate(['carried:0', 'web:b']), self.SUPERSEDED)
        with self.assertRaisesRegex(ValueError, r"missing carried IDs: \['carried:0'\]"):
            notes.validate_candidate(self.superseding_candidate(['web:b']), self.SUPERSEDED)

    def test_text_errors_name_the_field_and_the_rule(self):
        base = self.superseding_candidate(['carried:0', 'web:b'])
        cases = ((lambda c: c['bullets'].append({'text': 'One\ntwo', 'sources': ['web:b']}), 'bullet 2 text contains a newline'),
                 (lambda c: c.update(headline=' '), 'headline is empty'),
                 (lambda c: c['coverage'][1].update(fact='x' * 601), 'coverage carried:0 fact is 601 characters, over the 600 limit'),
                 (lambda c: c['coverage'][0].update(reason=None), 'coverage web:b reason is not a string'))
        for mutate, message in cases:
            invalid = copy.deepcopy(base); mutate(invalid)
            with self.subTest(message), self.assertRaisesRegex(ValueError, f'^{message}$'):
                notes.validate_candidate(invalid, self.SUPERSEDED)

    def test_every_player_change_needs_a_citing_bullet(self):
        manifest = {'changes': [{'id': 'web:replay'}, {'id': 'leyline:irma'}]}
        candidate = {'headline': 'Fewer broken games',
                     'bullets': [{'text': 'Error reports keep every choice.', 'sources': ['web:replay']}],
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

    def test_change_announced_by_an_earlier_same_day_entry_needs_no_second_bullet(self):
        # The day's second deployment lists the first one's changes again. A change its
        # entry already announced stays covered by the carried bullets, through any number
        # of deployments; a new player change still needs its own bullet.
        def deploy(run_id, earlier, new_ids):
            run, manifest, candidate = earlier
            release = {'tag_name': f'deploy-{run}', 'draft': False,
                       'body': '## 2026-12-12\n\n### Day\n\n' + ''.join(f"- {b['text']}\n" for b in candidate['bullets'])}
            def asset(tag, name):
                return manifest if name == 'manifest.json' else {'candidate': candidate}
            found = [{'id': i, 'title': i, 'revision': i, 'removed': False} for i in new_ids]
            deployment = {'frontend': 'f'*40, 'backend': 'f'*40, 'run_id': run_id, 'deployed_at': '2026-12-12T15:00:00Z', 'kind': 'full'}
            with patch.object(notes, 'releases', return_value=[release]), patch.object(notes, 'asset', side_effect=asset), \
                    patch.object(notes, 'changes', side_effect=lambda repo, before, after, label: [i for i in found if i['id'].startswith(label)]), \
                    patch.object(notes, 'pin', return_value='0'*40), patch.object(notes, 'present'), patch.object(notes, 'contains', return_value=False):
                return notes.collect(deployment, base={'day': '2026-12-11', 'frontend': 'a'*40, 'backend': 'a'*40})
        first = {'day': '2026-12-12', 'run_id': 13, 'changes': [{'id': 'web:ui'}]}
        first_draft = {'headline': 'Day', 'bullets': [{'text': 'Choices show card faces.', 'sources': ['web:ui']},
                                                      {'text': 'The table holds still.', 'sources': ['web:ui']}], 'coverage': []}
        second = deploy(14, (13, first, first_draft), ['web:ui', 'leyline:irma'])
        self.assertEqual([(i['id'], i.get('announced_in')) for i in second['changes'][:2]],
                         [('web:ui', ['carried:0', 'carried:1']), ('leyline:irma', None)])
        coverage = [{'id': i['id'], 'audience': 'player', 'fact': 'Fact.', 'reason': 'Visible.'} for i in second['changes']]
        carried_only = {'headline': 'Day', 'coverage': coverage,
                        'bullets': [{'text': 'Choices show card faces.', 'sources': ['carried:0']},
                                    {'text': 'The table holds still.', 'sources': ['carried:1']}]}
        with self.assertRaisesRegex(ValueError, r"uncited player IDs: \['leyline:irma'\]$"):
            notes.validate_candidate(carried_only, second)
        complete = copy.deepcopy(carried_only)
        complete['bullets'].append({'text': 'Irma no longer ends the game.', 'sources': ['leyline:irma']})
        notes.validate_candidate(complete, second)
        public, draft = notes.publication_snapshot(second, complete)
        notes.validate_candidate(draft['candidate'], public)
        third = deploy(15, (14, public, draft['candidate']), ['web:ui', 'leyline:irma'])
        self.assertEqual([i.get('announced_in') for i in third['changes'][:2]], [['carried:0', 'carried:1'], ['carried:2']])

    def test_surrounding_whitespace_is_stripped_before_validation(self):
        candidate = self.superseding_candidate(['carried:0', 'web:b'])
        candidate['headline'] += '\n'
        candidate['bullets'][0]['text'] = '  ' + candidate['bullets'][0]['text'] + '\n'
        notes.validate_candidate(notes.normalize_candidate(candidate), self.SUPERSEDED)
        self.assertEqual(candidate['bullets'][0]['text'], 'The Wasm engine now runs on every device.')

    def test_retry_explains_rewriting_a_superseded_carried_bullet_and_failure_names_each_attempt(self):
        def reply(candidate):
            content = {**candidate, 'coverage': {row['id']: {k: v for k, v in row.items() if k != 'id'} for row in candidate['coverage']}}
            response = MagicMock()
            response.__enter__.return_value = io.BytesIO(notes.json.dumps({'choices': [{'message': {'content': notes.json.dumps(content)}}]}).encode())
            return response
        def draft(*replies):
            with patch.dict(notes.os.environ, {'OPEN_ROUTER_API_KEY': 'test'}), patch.object(notes, 'model_evidence', return_value={}), \
                    patch.object(notes.urllib.request, 'urlopen', side_effect=replies) as urlopen:
                return notes.model_candidate('model', self.SUPERSEDED), urlopen
        dropped, cited = self.superseding_candidate(['web:b']), self.superseding_candidate(['carried:0', 'web:b'])
        padded = copy.deepcopy(cited)
        padded['bullets'][0]['text'] += '\n'
        result, urlopen = draft(reply(dropped), reply(padded))
        self.assertEqual(result['candidate']['bullets'], cited['bullets'])
        retry = notes.json.loads(urlopen.call_args.args[0].data)['messages'][-1]['content']
        self.assertIn('cite both the carried ID and the newer change ID', retry)
        result, _ = draft(reply(dropped), reply(dropped))
        self.assertRegex(result['error'], r"^attempt 1: .*carried:0.*; attempt 2: .*carried:0[^;]*$")
        result, _ = draft(reply(dropped), OSError('connection reset'))
        self.assertRegex(result['error'], r"^attempt 1: .*carried:0.*; attempt 2: connection reset$")
        no_coverage = MagicMock()
        no_coverage.__enter__.return_value = io.BytesIO(notes.json.dumps({'choices': [{'message': {'content': notes.json.dumps(
            {'headline': cited['headline'], 'bullets': cited['bullets']})}}]}).encode())
        result, urlopen = draft(no_coverage, reply(cited))
        self.assertEqual(result['candidate']['bullets'], cited['bullets'])
        retry = notes.json.loads(urlopen.call_args.args[0].data)['messages'][-1]['content']
        self.assertIn("Unexpected candidate fields: missing ['coverage'], extra []", retry)
        for bad, expected in (([], 'one JSON object, not a list'),
                              ({**cited, 'bullets': [{'text': cited['bullets'][0]['text']}]}, 'Malformed candidate: KeyError'),
                              ({**cited, 'coverage': {'web:b': 'player'}}, 'Malformed candidate: TypeError'),
                              ({**cited, 'bullets': [cited['bullets'][0]['text']]}, 'Malformed candidate: AttributeError')):
            malformed = MagicMock()
            malformed.__enter__.return_value = io.BytesIO(notes.json.dumps({'choices': [{'message': {'content': notes.json.dumps(bad)}}]}).encode())
            result, urlopen = draft(malformed, reply(cited))
            self.assertEqual(result['candidate']['bullets'], cited['bullets'])
            retry = notes.json.loads(urlopen.call_args.args[0].data)['messages'][-1]['content']
            self.assertIn(expected, retry)

    def test_request_reasons_with_room_for_the_answer_and_names_a_starved_reply(self):
        def respond(body):
            response = MagicMock()
            response.__enter__.return_value = io.BytesIO(notes.json.dumps(body).encode())
            return response
        cited = self.superseding_candidate(['carried:0', 'web:b'])
        with patch.dict(notes.os.environ, {'OPEN_ROUTER_API_KEY': 'test'}), patch.object(notes, 'model_evidence', return_value={}), \
                patch.object(notes.urllib.request, 'urlopen', side_effect=[
                    respond({'choices': [{'message': {'content': notes.json.dumps(cited)}}]}),
                    respond({'choices': [{'message': {'content': ''}, 'finish_reason': 'length'}]})]) as urlopen:
            notes.model_candidate(notes.MODEL, self.SUPERSEDED)
            starved = notes.model_candidate(notes.MODEL, self.SUPERSEDED)
        payload = notes.json.loads(urlopen.call_args_list[0].args[0].data)
        self.assertEqual(payload['model'], 'deepseek/deepseek-v4.1-flash')
        self.assertEqual(payload['reasoning'], {'effort': 'medium'})
        self.assertEqual(payload['provider'], {'require_parameters': True})
        self.assertTrue(payload['response_format']['json_schema']['strict'])
        # Reasoning tokens count against max_tokens, so the budget must leave room for the JSON.
        self.assertGreaterEqual(payload['max_tokens'], 32000)
        self.assertEqual(starved['error'], 'attempt 1: Empty reply (finish_reason length)')

    def test_refused_model_request_reports_only_the_replys_message(self):
        def refusal(body):
            return notes.urllib.error.HTTPError('https://openrouter.ai', 402, 'Payment Required', {}, io.BytesIO(body))
        def draft(body):
            with patch.dict(notes.os.environ, {'OPEN_ROUTER_API_KEY': 'test'}), patch.object(notes, 'model_evidence', return_value={}), \
                    patch.object(notes.urllib.request, 'urlopen', side_effect=[refusal(body)]) as urlopen:
                result = notes.model_candidate('model', self.SUPERSEDED)
            urlopen.assert_called_once()
            return result['error']
        status = 'attempt 1: HTTP Error 402: Payment Required'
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
            pulls = {'7': {'html_url': 'pull/7', 'body': 'Fix.'}, '8': {'html_url': 'pull/8', 'title': 'Explain docs', 'body': 'Docs.'}}
            with patch.object(notes, 'api', side_effect=lambda path: pulls[path.rsplit('/', 1)[1]]):
                items = notes.changes(repo, base, git('rev-parse', 'HEAD'), 'leyline')
        self.assertEqual([item['title'] for item in items], ['Land fix (#7)', 'Explain docs (#8)'])
        self.assertEqual(items[1]['files'], ['doc0.md', 'doc1.md', 'doc2.md'])
        self.assertIn('+2', items[1]['diff'])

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
                       'changes': [{'id': 'carried:0', 'title': 'Existing approved fix.'}]}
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
                    'changes': [{'id': 'web:abcd1234', 'title': 'Private title', 'description': 'Private reference', 'diff': 'Private diff'},
                                {'id': 'carried:0', 'title': 'Already public outcome'}],
                    'private': 'Private reference'}
        candidate = {'headline': 'Clearer gameplay', 'bullets': [{'text': 'Already public outcome', 'sources': ['carried:0'], 'internal_explanation': 'Private bullet sentinel'}],
                     'coverage': [{'id': 'web:abcd1234', 'audience': 'internal', 'fact': 'Private fact', 'reason': 'Private reason'},
                                  {'id': 'carried:0', 'audience': 'player', 'fact': 'Public outcome', 'reason': 'Retained'}]}
        notes.validate_candidate(candidate, manifest)
        public, draft = notes.publication_snapshot(manifest, candidate)
        notes.validate_candidate(draft['candidate'], public)
        self.assertEqual(public['changes'], [{'id': 'web:abcd1234'}, {'id': 'carried:0', 'title': 'Already public outcome'}])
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

    def test_published_headlines_inform_the_next_day(self):
        previous = {'day': '2026-10-01', 'frontend': 'a'*40, 'backend': 'a'*40, 'run_id': 40,
                    'changes': [{'id': 'web:old', 'title': 'Yesterday only'}], 'baseline': {'changes': ['Older history']}}
        release = {'tag_name': 'deploy-40', 'draft': False, 'body': '## 2026-10-01\n\n### Easier deck choices\n\n- A fix.'}
        deployment = {'frontend': 'b'*40, 'backend': 'b'*40, 'run_id': 50, 'deployed_at': '2026-10-02T10:00:00Z', 'kind': 'full'}
        with patch.object(notes, 'releases', return_value=[release]), patch.object(notes, 'asset', return_value=previous), patch.object(notes, 'changes', return_value=[]), patch.object(notes, 'pin', return_value='0'*40):
            manifest = notes.collect(deployment)
        self.assertEqual(manifest['recent_headlines'][0], 'Easier deck choices')
        self.assertEqual(manifest['baseline'], {key: previous[key] for key in ('day', 'frontend', 'backend', 'run_id')})

    def test_same_day_replaces_entry_and_newer_publication_blocks_stale_draft(self):
        manifest = {'day': '2026-09-30', 'run_id': 20, 'changes': [{'id': 'web:a'}]}
        candidate = {'headline': 'Two fixes', 'bullets': [{'text': 'Both fixes are available.', 'sources': ['web:a']}],
                     'coverage': [{'id': 'web:a', 'audience': 'player', 'fact': 'Two fixes.', 'reason': 'Visible.'}]}
        published = [{'tag_name': 'deploy-10', 'draft': False, 'body': '## 2026-09-30\n- Earlier fix.'}]
        def asset(tag, name):
            if name == 'draft.json':
                return {'candidate': candidate}
            return manifest if tag == 'deploy-20' else {**manifest, 'run_id': 10}
        with tempfile.TemporaryDirectory() as directory, patch.object(notes, 'releases', return_value=published), patch.object(notes, 'asset', side_effect=asset):
            output = Path(directory)
            notes.feed('deploy-20', output)
            feed = (output / 'whats-new.md').read_text()
            self.assertEqual(feed.count('## 2026-09-30'), 1)
            self.assertIn('Both fixes', feed)
            self.assertIn('## 2026-09-28', feed)
            manifest['run_id'] = 5
            with self.assertRaises(ValueError):
                notes.feed('deploy-20', output)

    def test_oversized_history_drops_the_oldest_days_and_names_them(self):
        manifest = {'day': '2026-12-22', 'run_id': 99, 'changes': [{'id': 'web:a'}]}
        candidate = {'headline': 'Newest', 'bullets': [{'text': 'Newest fix.', 'sources': ['web:a']}],
                     'coverage': [{'id': 'web:a', 'audience': 'player', 'fact': 'Fix.', 'reason': 'Visible.'}]}
        # 10,000 characters but 30,000 bytes a day: two fit the limit, though all would by characters.
        published = [{'tag_name': f'deploy-{day}', 'draft': False, 'body': f'## 2026-12-{day}\n\n- {"’" * 10000}'}
                     for day in (19, 20, 21)]
        def asset(tag, name):
            if name == 'draft.json':
                return {'candidate': candidate}
            return manifest if tag == 'deploy-99' else {'day': f'2026-12-{tag[-2:]}', 'run_id': int(tag[-2:])}
        with tempfile.TemporaryDirectory() as directory, patch.object(notes, 'releases', return_value=published), \
                patch.object(notes, 'asset', side_effect=asset), patch('sys.stdout', new_callable=io.StringIO) as log:
            notes.feed('deploy-99', Path(directory))
            feed = (Path(directory) / 'whats-new.md').read_bytes()
            page = Path(directory) / 'changelog-entries.html'
            notes.changelog(Path(directory) / 'changelog.md', Path('/dev/null'), page)
            days = notes.DAY_ID.findall(page.read_text())
        self.assertLessEqual(len(feed), 65536)
        self.assertEqual(notes.re.findall(r'^## (.+)$', feed.decode(), notes.re.M), ['2026-12-22', '2026-12-21', '2026-12-20'])
        self.assertIn('Left out of the feed to fit 65536 bytes: 2026-12-19, 2026-10-09', log.getvalue())
        # The changelog page keeps the days the feed left out, down to the first in history.md.
        self.assertEqual(days[:5], ['2026-12-22', '2026-12-21', '2026-12-20', '2026-12-19', '2026-10-09'])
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
