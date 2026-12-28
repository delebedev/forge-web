#!/usr/bin/env python3
"""Reject frontend-only releases that change backend or unknown build inputs."""
import re
import subprocess
import sys


ALLOWED_FILES = {'package.json', 'bun.lock', 'vite.config.ts',
                 'eslint.config.js', 'playwright.config.ts', 'AGENTS.md', 'README.md',
                 'tools/release/frontend-release-scope.py', 'tools/release/test_frontend_release_scope.py',
                 '.github/workflows/publish-web.yml', '.github/workflows/web-ci.yml',
                 '.github/workflows/engine-cache.yml', '.github/actions/engine-cache/action.yml',
                 # The product server builds without Leyline; the pin only feeds the browser engine.
                 'leyline'}


# A test walks the server's imports to ensure it never bundles frontend-only files.
TOOLING_PREFIXES = ('tools/browser-driver/', 'tools/ci/', 'tools/dev/', 'tools/lib/')


def frontend_only(path):
    return (
        path.startswith(('client/', 'content/decks/', 'content/tools/', 'e2e/', 'docs/', '.storybook/',
                         'browser-engine/', 'leyline/') + TOOLING_PREFIXES) or path in ALLOWED_FILES or
        re.fullmatch(r'tsconfig(?:\.[\w-]+)?\.json', path) is not None
    )


def check_scope(checkout, backend):
    if not re.fullmatch(r'[0-9a-f]{40}', backend):
        raise ValueError('Invalid running backend revision')
    subprocess.run(['git', '-C', checkout, 'cat-file', '-e', f'{backend}^{{commit}}'], check=True,
                   capture_output=True)
    changed = subprocess.check_output(
        ['git', '-C', checkout, 'diff', '--no-renames', '--name-only', '-z', backend, 'HEAD'], text=True,
    ).split('\0')
    rejected = [p for p in changed if p and not frontend_only(p)]
    if rejected:
        raise ValueError('Full deployment required for: ' + ', '.join(rejected))


def classify(checkout, backend):
    try:
        check_scope(checkout, backend)
    except (ValueError, subprocess.CalledProcessError):
        return 'full'
    return 'web'


if __name__ == '__main__':
    if len(sys.argv) == 4 and sys.argv[1] == '--classify':
        print(classify(*sys.argv[2:]))
    else:
        check_scope(*sys.argv[1:])
        print('Frontend scope verified against running backend')
