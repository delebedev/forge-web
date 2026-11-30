"""Annotate each story a Chromatic JUnit report marks as errored or failed.

The Chromatic CLI prints only a count of component errors. Its JUnit report names each
test: component errors (BROKEN) and capture failures (FAILED) are <error> elements,
denied or unreviewed changes are <failure> elements. Both are annotated so a red build
always names a story.
"""

import glob
import sys
import xml.etree.ElementTree as ET


def main(pattern: str) -> None:
    paths = sorted(glob.glob(pattern))
    if not paths:
        print(f'::warning title=Chromatic report missing::no file matches {pattern}')
        return
    for path in paths:
        named = 0
        for case in ET.parse(path).iter('testcase'):
            for kind in ('error', 'failure'):
                element = case.find(kind)
                if element is None:
                    continue
                named += 1
                story = f"{case.get('classname')} > {case.get('name')}".strip()
                detail = element.get('message') or (element.text or '').strip()
                print(f'::error title=Chromatic {kind}::{story}: {detail}')
        if named == 0:
            print(f'::warning title=Chromatic report without errors::{path} names no errored story')


if __name__ == '__main__':
    main(sys.argv[1] if len(sys.argv) > 1 else 'chromatic-build-*.xml')
