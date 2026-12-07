import { expect, test } from 'bun:test'
import { typesSource } from './gre-types.mjs'

function descriptor(messaging: object) {
  return {
    nested: {
      wotc: {
        nested: {
          mtgo: {
            nested: {
              gre: { nested: { external: { nested: { messaging: { nested: messaging } } } } },
            },
          },
        },
      },
    },
  }
}

test('enum keys drop the rename-map suffix only while they stay unique', () => {
  const source = typesSource(
    descriptor({
      Kind: { values: { None_add3: 0, Cast: 1, Play_add3: 2, Play_a526: 3 } },
    }),
  )
  expect(source).toContain('  None: 0,')
  expect(source).toContain('  Cast: 1,')
  expect(source).toContain('  Play_add3: 2,')
  expect(source).toContain('  Play_a526: 3,')
  expect(source).toContain('export type Kind = (typeof Kind)[keyof typeof Kind]')
})

test('messages are optional-field object types over scalars, enums, nested and repeated types', () => {
  const source = typesSource(
    descriptor({
      Kind: { values: { A: 0 } },
      Holder: {
        fields: {
          id: { type: 'uint32', id: 1 },
          total: { type: 'int64', id: 2 },
          blob: { type: 'bytes', id: 3 },
          kind: { type: 'Kind', id: 4 },
          kinds: { rule: 'repeated', type: 'Kind', id: 5 },
          spec: { type: 'Spec', id: 6 },
          tags: { keyType: 'string', type: 'uint32', id: 7 },
        },
        nested: { Spec: { fields: { flag: { type: 'bool', id: 1 } } } },
      },
    }),
  )
  for (const line of [
    'export type Holder = {',
    '  id?: number',
    '  total?: number',
    '  blob?: Uint8Array',
    '  kind?: Kind',
    '  kinds?: Kind[]',
    '  spec?: Holder_Spec',
    '  tags?: Record<string, number>',
    'export type Holder_Spec = {',
    '  flag?: boolean',
  ]) {
    expect(source).toContain(line)
  }
})

test('a field of an unknown type is an error', () => {
  expect(() => typesSource(descriptor({ M: { fields: { x: { type: 'Missing', id: 1 } } } }))).toThrow(
    'Unresolved GRE type Missing',
  )
})
