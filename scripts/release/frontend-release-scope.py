#!/usr/bin/env python3
"""Reject frontend-only releases that change backend or unknown build inputs."""
import re
import subprocess
import sys


# The compiled product server bundles these otherwise frontend-only files, so changing one
# changes the backend. test_frontend_release_scope.py keeps this equal to the server's imports.
SERVER_FRONTEND_INPUTS = frozenset()

ALLOWED_FILES = {'index.html', 'package.json', 'bun.lock', 'vite.config.ts',
                 'eslint.config.js', 'playwright.config.ts', 'AGENTS.md', 'README.md', 'DESIGN.md',
                 'scripts/build/seo.ts', 'scripts/build/check-seo.ts',
                 'scripts/release/frontend-release-scope.py', 'scripts/release/test_frontend_release_scope.py',
                 '.github/workflows/publish-web.yml', '.github/workflows/web-ci.yml',
                 'scripts/build/build-browser-catalog.py', 'scripts/build/test_build_browser_catalog.py',
                 'scripts/build/build-browser-release.mjs', 'scripts/build/browser-worker-source.mjs',
                 'scripts/build/browser-worker-source.d.mts',
                 'scripts/challenges/browser-challenge-manifest.ts',
                 # The product server builds without Leyline; the pin only feeds the browser engine.
                 'leyline'}


# CI, developer and test-harness scripts and tools. The product server is compiled from
# server/main.ts and its imports alone (scripts/release/build-server.sh), so none of these reach
# it. A server import of one fails test_server_frontend_inputs_match_server_imports until the file
# is listed in SERVER_FRONTEND_INPUTS, which makes its changes a full release again.
TOOLING_PREFIXES = ('scripts/ci/', 'scripts/dev/', 'scripts/lib/', 'tools/')


def frontend_only(path):
    return (
        path.startswith(('src/', 'public/', 'e2e/', 'docs/', '.storybook/', 'browser-engine/',
                         'leyline/') + TOOLING_PREFIXES) or path in ALLOWED_FILES or
        re.fullmatch(r'tsconfig(?:\.[\w-]+)?\.json', path) is not None
    )


def check_scope(checkout, backend):
    if not re.fullmatch(r'[0-9a-f]{40}', backend):
        raise ValueError('Invalid running backend revision')
    subprocess.run(['git', '-C', checkout, 'cat-file', '-e', f'{backend}^{{commit}}'], check=True,
                   capture_output=True)
    changed = subprocess.check_output(
        ['git', '-C', checkout, 'diff', '--name-only', '-z', backend, 'HEAD'], text=True,
    ).split('\0')
    rejected = [p for p in changed if p and (p in SERVER_FRONTEND_INPUTS or not frontend_only(p))]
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
