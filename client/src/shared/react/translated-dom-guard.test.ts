import { describe, expect, test } from 'bun:test'
import { guardTranslatedDom } from './translated-dom-guard'

function fakeDom() {
  const calls: string[] = []
  const proto = {
    removeChild(this: { name: string }, child: { name: string }) {
      calls.push(`remove ${child.name} from ${this.name}`)
      return child
    },
    insertBefore(this: { name: string }, node: { name: string }, before: { name: string } | null) {
      calls.push(`insert ${node.name} into ${this.name} before ${before?.name ?? 'end'}`)
      return node
    },
  }
  guardTranslatedDom(proto as unknown as Node)
  const parent = Object.assign(Object.create(proto), { name: 'parent' }) as Node & { name: string }
  const child = { name: 'child', parentNode: parent } as unknown as Node
  const translated = { name: 'translated', parentNode: null } as unknown as Node
  const added = { name: 'added', parentNode: null } as unknown as Node
  return { calls, parent, child, translated, added }
}

describe('guardTranslatedDom', () => {
  test('removes and inserts around a node the parent still holds', () => {
    const { calls, parent, child, added } = fakeDom()
    parent.insertBefore(added, child)
    parent.removeChild(child)
    expect(calls).toEqual(['insert added into parent before child', 'remove child from parent'])
  })

  test('skips removing a text node translation already replaced', () => {
    const { calls, parent, translated } = fakeDom()
    expect(parent.removeChild(translated)).toBe(translated)
    expect(calls).toEqual([])
  })

  test('appends a node whose reference translation already replaced', () => {
    const { calls, parent, translated, added } = fakeDom()
    expect(parent.insertBefore(added, translated)).toBe(added)
    expect(calls).toEqual(['insert added into parent before end'])
  })
})
