from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

from tools.ci import ci_scope


class CiScopeTest(unittest.TestCase):
    def test_only_non_runtime_inputs_take_the_light_path(self):
        for path in ['client/src/ui/Board.module.css', 'client/src/ui/Board.module.css.d.ts',
                     'client/src/engine/runtime/gre-store.test.ts', 'client/src/ui/Board.stories.tsx',
                     'client/src/shared/Card.test.tsx', 'client/public/icon.svg',
                     '.storybook/preview.ts', 'docs/diagram.svg', 'tools/release/notes/history.md',
                     'browser-engine/src/wasmShim/README.md',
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
                     'content/decks/constructed/Boros Burn.txt', 'leyline', 'package.json', 'bunfig.toml',
                     'tools/ci/ci_scope.py', 'client/index.html', 'unknown-input',
                     'client/public/whats-new.md', 'client/public/README.md', '.github/workflows/web-ci.yml',
                      '.github/actions/playwright-browsers/action.yml',
                      'tools/release/build-server.sh',
                      'tools/release/check-server-distribution.sh', 'e2e/suites.json',
                      'e2e/product/deck-journeys.spec.ts', 'e2e/engine/telemetry.spec.ts']:
            with self.subTest(path=path):
                self.assertEqual('full', ci_scope.classify_paths(['client/src/ui/Board.module.css', path]))
        self.assertEqual('full', ci_scope.classify_paths([]))

    def test_only_markdown_nothing_reads_takes_the_docs_path(self):
        docs = ['docs/ci.md', 'README.md', 'REVIEW.md', 'e2e/AGENTS.md', 'client/src/engine/README.md',
                'client/src/features/match/AGENTS.md', 'browser-engine/runtime.md',
                '.github/pull_request_template.md']
        self.assertEqual('docs', ci_scope.classify_paths(docs))
        for path, kind in {'client/src/ui/Board.module.css': 'web', 'docs/diagram.svg': 'web',
                           'client/src/ui/Board.stories.tsx': 'web', 'client/src/new-feature.ts': 'full',
                           'client/public/README.md': 'full', 'client/tools/fixtures/changelog.md': 'full',
                           'tools/release/notes/prompt.md': 'web'}.items():
            with self.subTest(path=path):
                self.assertEqual(kind, ci_scope.classify_paths([*docs, path]))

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


    def test_cli_emits_only_the_kind(self):
        command = [sys.executable, ci_scope.__file__, '.', 'HEAD']
        self.assertEqual('full\n', subprocess.check_output(command, text=True))
        self.assertNotEqual(0, subprocess.run([*command, '--breadth'], capture_output=True).returncode)


if __name__ == '__main__':
    unittest.main()
