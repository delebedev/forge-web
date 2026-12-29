import assert from 'node:assert/strict'
import test from 'node:test'
import { anchors, brokenLinks } from './docs-links.mjs'

const check = (text, others = {}) => {
  const files = { 'docs/a.md': text, ...others }
  return brokenLinks(Object.keys(files), ['leyline'], (path) => files[path])
}

test('a relative link needs its file and its heading', () => {
  const others = { 'docs/b.md': '# Top\n## The `gate`, again\n', 'src/x.ts': '' }
  const good = [
    '[b](b.md) [h](b.md#the-gate-again) [up](../src/x.ts#L4) [dir](../src/) [root](/docs/b.md)',
    '[self](#here) [web](https://example.test/x.md) [mail](mailto:a@example.test)',
    '[pinned](../leyline/docs/gone.md) `[code](gone.md)` ![i](../src/x.ts "title")',
    '```md\n[example](gone.md)\n# Not a heading\n```',
    '[ref]: b.md',
    '# Here',
  ].join('\n')
  assert.deepEqual(check(good, others), [])
  const bad = [
    '[a](gone.md)',
    '[b](b.md#gone) and [B](B.md)',
    '[c](#not-a-heading)',
    '[ref]: ../gone.ts',
    '<img src="gone.png">',
    '```\n# Not a heading\n```',
  ].join('\n')
  assert.deepEqual(check(bad, others).sort(), [
    'docs/a.md:1: gone.md',
    'docs/a.md:2: B.md',
    'docs/a.md:2: b.md#gone',
    'docs/a.md:3: #not-a-heading',
    'docs/a.md:4: ../gone.ts',
    'docs/a.md:5: gone.png',
  ])
})

test('anchors follow GitHub: repeats are numbered, link text counts, explicit ids work', () => {
  assert.deepEqual(
    [...anchors('# One\n## One\n### A [link](x.md) & `code_x`\n<a id="own"></a>')],
    ['one', 'one-1', 'a-link--code_x', 'own'],
  )
})
