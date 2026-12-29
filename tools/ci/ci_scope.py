"""Select runtime gates independently of deployment scope."""
from pathlib import PurePosixPath
import subprocess
import sys


ASSET_SUFFIXES = {'.css', '.svg', '.png', '.jpg', '.jpeg', '.webp', '.gif', '.ico',
                  '.woff', '.woff2', '.ttf', '.otf', '.eot'}


# Markdown that a build, test or release step reads stays on the full path.
MARKDOWN_INPUTS = ('client/', 'browser-engine/tools/', 'content/tools/', 'e2e/challenges/',
                   'tools/ci/', 'tools/dev/', 'tools/lib/', 'tools/release/')

# Release tooling and repository settings that no Web CI runtime job reads. The
# changes job still runs the script unit tests.
TOOLING_INPUTS = ('tools/release/notes/', 'tools/release/release_notes.py',
                  'tools/release/test_release_notes.py',
                  'tools/release/build-release.sh',
                  '.github/CODEOWNERS', '.github/ISSUE_TEMPLATE/')

# Folder guides for people and agents. No build or test reads them, except that
# client/public/ is published as it is.
GUIDES = {'README.md', 'AGENTS.md'}


def ui_only(path):
    if PurePosixPath(path).name in GUIDES and not path.startswith('client/public/'):
        return True
    if path.startswith(('docs/', '.storybook/', 'e2e/storybook/')):
        return True
    if path.endswith('.md') and not path.startswith(MARKDOWN_INPUTS):
        return True
    if path.startswith('client/src/') and path.endswith(('.d.ts', '.test.ts', '.test.tsx',
                                                       '.stories.ts', '.stories.tsx')):
        return True
    return path.startswith(('client/src/', 'client/public/')) and PurePosixPath(path).suffix in ASSET_SUFFIXES


def tooling_only(path):
    if path.startswith('.github/workflows/'):
        return path != '.github/workflows/web-ci.yml'
    return path.startswith(TOOLING_INPUTS)


def docs_only(path):
    # Files under browser-engine/src/ are inputs of the engine build and its cache key.
    return path.endswith('.md') and ui_only(path) and not path.startswith('browser-engine/src/')


def classify_paths(paths):
    # Unknown inputs and executable source require the real runtime gates.
    if not paths or not all(ui_only(path) or tooling_only(path) for path in paths):
        return 'full'
    return 'docs' if all(map(docs_only, paths)) else 'web'


def changed(checkout, base):
    paths = subprocess.check_output(
        ['git', '-C', checkout, 'diff', '--no-renames', '--name-only', '-z', base, 'HEAD', '--'],
        text=True, stderr=subprocess.DEVNULL,
    ).split('\0')
    return [path for path in paths if path]


def classify(checkout, base):
    try:
        return classify_paths(changed(checkout, base))
    except subprocess.CalledProcessError:
        return 'full'


if __name__ == '__main__':
    if len(sys.argv) != 3:
        sys.exit('Usage: ci_scope.py <checkout> <base>')
    print(classify(*sys.argv[1:]))
