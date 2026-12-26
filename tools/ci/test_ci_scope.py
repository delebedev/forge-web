from pathlib import Path
import subprocess
import tempfile
import unittest

from tools.ci import ci_scope


class CiScopeTest(unittest.TestCase):
    def test_only_non_runtime_inputs_take_the_light_path(self):
        for path in ['client/src/ui/Board.module.css', 'client/src/ui/Board.module.css.d.ts',
                     'client/src/engine/runtime/gre-store.test.ts', 'client/src/ui/Board.stories.tsx',
                     'client/src/shared/Card.test.tsx', 'client/public/icon.svg', 'docs/architecture.md',
                     '.storybook/preview.ts', 'README.md', 'e2e/AGENTS.md',
                     '.github/pull_request_template.md', 'tools/release/notes/history.md',
                     'tools/release/release_notes.py', '.github/CODEOWNERS',
                     '.github/workflows/release-notes.yml', '.github/workflows/leyline-pin.yml',
                     'e2e/storybook/stories.spec.ts']:
            with self.subTest(path=path):
                self.assertEqual('web', ci_scope.classify_paths([path]))
        for path in ['client/src/engine/runtime/gre-store.ts',
                     'client/src/shell/AppShell.tsx', 'client/src/shared/react/create-external-store.ts',
                     'client/src/new-feature.ts', 'client/public/challenges/bolt.pzl',
                     'client/public/browser-engine/release.json', 'browser-engine/worker/engine-worker.js',
                     'server/app.ts', 'content/card-images.sqlite',
                     'content/decks/Pauper Red Burn.txt', 'leyline', 'package.json', 'bunfig.toml',
                     'tools/ci/ci_scope.py', 'client/index.html', 'unknown-input',
                     'client/public/whats-new.md', '.github/workflows/web-ci.yml',
                     '.github/actions/playwright-browsers/action.yml',
                     'tools/release/build-server.sh',
                     'tools/release/check-server-distribution.sh', 'e2e/suites.json']:
            with self.subTest(path=path):
                self.assertEqual('full', ci_scope.classify_paths(['client/src/ui/Board.module.css', path]))
        self.assertEqual('full', ci_scope.classify_paths([]))

    def test_git_range_includes_deleted_and_renamed_runtime_source(self):
        with tempfile.TemporaryDirectory(prefix='ci-scope-') as directory:
            root = Path(directory)

            def git(*args):
                return subprocess.check_output(['git', '-C', directory, *args], text=True).strip()

            def commit():
                git('add', '.')
                git('commit', '-qm', 'scope fixture')
                return git('rev-parse', 'HEAD')

            git('init', '-q')
            git('config', 'user.name', 'CI Scope Test')
            git('config', 'user.email', 'scope@example.test')
            (root / 'client/src').mkdir(parents=True)
            (root / 'client/src/runtime.ts').write_text('runtime')
            (root / 'client/src/board.css').write_text('board')
            base = commit()
            (root / 'client/src/board.css').write_text('changed board')
            commit()
            self.assertEqual('web', ci_scope.classify(directory, base))
            (root / 'docs').mkdir()
            git('mv', 'client/src/runtime.ts', 'docs/runtime.md')
            commit()
            self.assertEqual('full', ci_scope.classify(directory, base))
            self.assertEqual('full', ci_scope.classify(directory, '0' * 40))
            self.assertEqual('full', ci_scope.classify(directory, git('rev-parse', 'HEAD')))


class ProofBreadthTest(unittest.TestCase):
    def test_product_changes_and_engine_pins_keep_representative_pr_proof(self):
        for paths in [['leyline'], ['client/src/engine/runtime/gre-store.ts'],
                      ['client/src/features/match/board/Board.tsx', 'e2e/match/gre-priority.spec.ts'],
                      ['e2e/match/gre-cost-choice.spec.ts'], ['e2e/match/gre-repeatable-cost.spec.ts'],
                      ['e2e/match/gre-known-opponent-hand.spec.ts'],
                      ['e2e/match/gre-hand-reach.spec.ts'], ['e2e/product/limited-course.spec.ts'],
                      ['client/src/features/match/board/audio.test.ts'],
                      ['client/src/features/match/MatchRoute.tsx', 'e2e/match/match-route.spec.ts'],
                      ['browser-engine/worker/index.js'], ['tools/release/notes/history.md'],
                      ['tools/browser-driver/runner.ts']]:
            for suite in ci_scope.SUITES:
                with self.subTest(paths=paths, suite=suite):
                    self.assertEqual('pr', ci_scope.proof_breadth(paths, suite))
            self.assertEqual('pr', ci_scope.proof_breadth(paths))

    def test_server_changes_run_the_product_lane_in_full_and_gameplay_representatives(self):
        for path in ['server/app.ts', 'server/contract/wire-schemas.ts',
                     'content/card-images.sqlite', 'content/decks/Pauper Red Burn.txt',
                     'e2e/server-parity/auth.test.ts']:
            with self.subTest(path=path):
                self.assertEqual('full', ci_scope.proof_breadth([path], 'product'))
                self.assertEqual('pr', ci_scope.proof_breadth([path], 'gre'))
                self.assertEqual('pr', ci_scope.proof_breadth([path], 'catalog'))
                self.assertEqual('pr', ci_scope.proof_breadth([path]))

    def test_control_inputs_helpers_fixtures_and_unknown_specs_force_full(self):
        for path in ['tools/ci/ci_scope.py', 'tools/ci/ci-browser-selection.mjs',
                     '.github/workflows/web-ci.yml', 'playwright.config.ts', 'e2e/suites.json',
                     'e2e/support/gre-acceptance.ts', 'e2e/support/gre-test.ts', 'e2e/new-family.spec.ts',
                     'e2e/fixtures/new.pzl', 'package.json', 'unknown-input']:
            with self.subTest(path=path):
                for suite in ci_scope.SUITES:
                    self.assertEqual('full', ci_scope.proof_breadth(['leyline', path], suite))
                self.assertEqual('full', ci_scope.proof_breadth(['leyline', path]))
        self.assertEqual('full', ci_scope.proof_breadth([]))
        self.assertEqual('full', ci_scope.proof_breadth(
            ['e2e/fixtures/new.pzl', 'e2e/match/gre-priority.spec.ts']))

    def test_explain_names_the_paths_that_widen_scope_and_breadth(self):
        paths = ['docs/ci.md', 'server/app.ts', 'client/src/shell/AppShell.tsx']
        self.assertEqual({
            'paths': paths,
            'kind': 'full',
            'full-scope-paths': ['server/app.ts', 'client/src/shell/AppShell.tsx'],
            'breadth': {'product': 'full', 'gre': 'pr', 'catalog': 'pr'},
            'full-breadth-paths': {'product': ['server/app.ts'], 'gre': [], 'catalog': []},
        }, ci_scope.explain(paths))
        light = ci_scope.explain(['docs/ci.md'])
        self.assertEqual(('web', []), (light['kind'], light['full-scope-paths']))

    def test_manifest_lists_existing_specs(self):
        root = Path(__file__).resolve().parents[2]
        for spec in ci_scope.SUITE_SPECS:
            with self.subTest(spec=spec):
                self.assertTrue((root / spec).is_file())


if __name__ == '__main__':
    unittest.main()
