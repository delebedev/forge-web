import importlib.util
from pathlib import Path
import re
import subprocess
import tempfile
import unittest

spec = importlib.util.spec_from_file_location('frontend_scope', Path(__file__).with_name('frontend-release-scope.py'))
scope = importlib.util.module_from_spec(spec)
spec.loader.exec_module(scope)

ROOT = Path(__file__).resolve().parents[2]
RELATIVE_IMPORT = re.compile(r'''(?:\bfrom\s*|\bimport\s*\(?\s*)(['"])(\.{1,2}/.+?)\1''')


def server_inputs():
    """Repository files reachable from the product server entry point through relative imports."""
    found, pending = set(), [ROOT / 'server/main.ts']
    while pending:
        path = pending.pop()
        if path in found:
            continue
        found.add(path)
        if path.suffix not in ('.ts', '.tsx', '.js', '.mjs'):
            continue
        for _, specifier in RELATIVE_IMPORT.findall(path.read_text()):
            target = (path.parent / specifier).resolve()
            candidates = [target, Path(f'{target}.ts'), Path(f'{target}.tsx'), target / 'index.ts']
            resolved = next((c for c in candidates if c.is_file()), None)
            if resolved is None:
                raise AssertionError(f'Unresolved server import {specifier} in {path}')
            pending.append(resolved)
    return {str(path.relative_to(ROOT)) for path in found}


class FrontendScopeTest(unittest.TestCase):
    def test_compares_all_changes_against_running_backend(self):
        with tempfile.TemporaryDirectory(prefix='frontend-scope-') as directory:
            root = Path(directory)

            def git(*args):
                return subprocess.check_output(['git', '-C', directory, *args], text=True).strip()

            git('init', '-q')
            git('config', 'user.name', 'Scope Test')
            git('config', 'user.email', 'scope@example.test')
            (root / 'server').mkdir()
            (root / 'client/src').mkdir(parents=True)
            (root / 'server/main.kt').write_text('initial')
            (root / 'client/src/app.ts').write_text('initial')
            git('add', '.')
            git('commit', '-qm', 'base')
            base = git('rev-parse', 'HEAD')
            (root / 'client/src/app.ts').write_text('frontend change')
            git('commit', '-qam', 'frontend')
            scope.check_scope(directory, base)
            (root / '.github/workflows').mkdir(parents=True)
            (root / '.github/workflows/web-ci.yml').write_text('frontend routing')
            (root / '.github/actions/engine-cache').mkdir(parents=True)
            (root / '.github/actions/engine-cache/action.yml').write_text('engine cache')
            (root / '.storybook').mkdir()
            (root / '.storybook/preview.css').write_text('card art mode')
            git('add', '.')
            git('commit', '-qm', 'ci routing')
            scope.check_scope(directory, base)
            (root / 'client/tools').mkdir(parents=True)
            for name in ['seo.ts', 'check-seo.ts']:
                (root / 'client/tools' / name).write_text('static page build')
            git('add', '.')
            git('commit', '-qm', 'static routes')
            scope.check_scope(directory, base)
            (root / 'browser-engine/src').mkdir(parents=True)
            (root / 'browser-engine/src/runtime.kt').write_text('browser runtime')
            git('add', '.')
            git('commit', '-qm', 'browser runtime')
            scope.check_scope(directory, base)
            self.assertEqual('web', scope.classify(directory, base))
            # The product server builds without Leyline, so engine inputs ship as a frontend release.
            git('update-index', '--add', '--cacheinfo', f'160000,{base},leyline')
            (root / 'browser-engine/src/projector.kt').write_text('card text')
            (root / 'browser-engine/build.gradle.kts').write_text('engine build')
            (root / 'browser-engine/gradle').mkdir()
            (root / 'browser-engine/gradle/libs.versions.toml').write_text('engine versions')
            (root / 'browser-engine/tools').mkdir()
            (root / 'browser-engine/tools/build-browser-catalog.py').write_text('catalog')
            git('add', 'browser-engine')
            git('commit', '-qm', 'engine pin')
            self.assertEqual('web', scope.classify(directory, base))
            frontend = git('rev-parse', 'HEAD')
            git('checkout', '-qb', 'squashed', base)
            git('cherry-pick', '--no-commit', frontend)
            git('commit', '-qm', 'squashed frontend')
            scope.check_scope(directory, frontend)
            (root / 'server/main.kt').write_text('backend change')
            git('commit', '-qam', 'backend')
            with self.assertRaisesRegex(ValueError, 'server/main.kt'):
                scope.check_scope(directory, base)
            self.assertEqual('full', scope.classify(directory, base))
            backend = git('rev-parse', 'HEAD')
            (root / 'tools').mkdir(exist_ok=True)
            (root / 'tools/server-build.ts').write_text('unknown build input')
            git('add', '.')
            git('commit', '-qm', 'unknown script')
            with self.assertRaisesRegex(ValueError, 'tools/server-build.ts'):
                scope.check_scope(directory, backend)
            self.assertEqual('full', scope.classify(directory, '0' * 40))

    def test_server_never_bundles_frontend_only_files(self):
        inputs = server_inputs()
        self.assertIn('server/platform/resources.ts', inputs)
        self.assertIn('content/card-images.sqlite', inputs)
        self.assertEqual(set(), {path for path in inputs if scope.frontend_only(path)})

    def test_changing_or_moving_embedded_content_requires_a_full_release(self):
        with tempfile.TemporaryDirectory(prefix='frontend-scope-') as directory:
            root = Path(directory)

            def git(*args):
                return subprocess.check_output(['git', '-C', directory, *args], text=True).strip()

            git('init', '-q')
            git('config', 'user.name', 'Scope Test')
            git('config', 'user.email', 'scope@example.test')
            paths = ['content/card-images.sqlite']
            for path in paths:
                (root / path).parent.mkdir(parents=True, exist_ok=True)
                (root / path).write_text('initial')
            git('add', '.')
            git('commit', '-qm', 'base')
            for path in paths:
                with self.subTest(path=path):
                    base = git('rev-parse', 'HEAD')
                    (root / path).write_text('changed content')
                    git('commit', '-qam', 'content change')
                    self.assertEqual('full', scope.classify(directory, base))

                    before_move = git('rev-parse', 'HEAD')
                    (root / 'client/public').mkdir(parents=True, exist_ok=True)
                    git('mv', path, 'client/public/')
                    git('commit', '-qm', 'content move')
                    self.assertEqual('full', scope.classify(directory, before_move))

    def test_deck_and_tooling_changes_do_not_restart_the_server(self):
        with tempfile.TemporaryDirectory(prefix='frontend-scope-') as directory:
            root = Path(directory)

            def git(*args):
                return subprocess.check_output(['git', '-C', directory, *args], text=True).strip()

            git('init', '-q')
            git('config', 'user.name', 'Scope Test')
            git('config', 'user.email', 'scope@example.test')
            (root / 'server').mkdir()
            (root / 'server/main.ts').write_text('initial')
            git('add', '.')
            git('commit', '-qm', 'base')
            base = git('rev-parse', 'HEAD')
            for path in ['content/decks/Pauper Red Burn.txt',
                         'e2e/challenges/check-browser-challenges.ts', 'tools/ci/ci-browser-selection.test.mjs',
                         'tools/dev/story-shots.mjs',
                         'tools/lib/playwright-ports.ts', 'tools/browser-driver/executor.ts']:
                (root / path).parent.mkdir(parents=True, exist_ok=True)
                (root / path).write_text('tooling')
                git('add', '.')
                git('commit', '-qm', path)
                self.assertEqual('web', scope.classify(directory, base), path)
            # Scripts that build or package the server still restart it.
            (root / 'tools/release').mkdir(exist_ok=True)
            for path in ['tools/release/build-server.sh', 'tools/release/build-full-release.sh']:
                with self.subTest(path=path):
                    before_script = git('rev-parse', 'HEAD')
                    (root / path).write_text('server packaging')
                    git('add', '.')
                    git('commit', '-qm', path)
                    with self.assertRaisesRegex(ValueError, re.escape(path)):
                        scope.check_scope(directory, before_script)


if __name__ == '__main__':
    unittest.main()
