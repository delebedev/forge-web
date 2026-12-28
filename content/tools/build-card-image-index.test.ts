import { expect, test } from 'bun:test'
import { Database } from 'bun:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildIndex, parseOptions } from './build-card-image-index'

type ArtworkRow = [normal: string, back: string | null]

function readIndex(path: string): {
  rows: Map<string, ArtworkRow>
  metadata: Map<string, string>
} {
  const database = new Database(path, { readonly: true })
  try {
    const rows = new Map<string, ArtworkRow>(
      database
        .query<
          { lookup_name: string; is_token: number; normal_url: string; back_url: string | null },
          []
        >('SELECT lookup_name, is_token, normal_url, back_url FROM card_images')
        .all()
        .map((row) => [`${row.lookup_name}:${row.is_token}`, [row.normal_url, row.back_url]]),
    )
    const metadata = new Map<string, string>(
      database
        .query<{ key: string; value: string }, []>('SELECT key, value FROM metadata')
        .all()
        .map((row) => [row.key, row.value]),
    )
    return { rows, metadata }
  } finally {
    database.close()
  }
}

function withOutput(run: (output: string) => Promise<void>): Promise<void> {
  const directory = mkdtempSync(join(tmpdir(), 'card-image-index-'))
  return run(join(directory, 'images.sqlite')).finally(() =>
    rmSync(directory, { recursive: true, force: true }),
  )
}

test('an option followed by another option has no operand', () => {
  expect(() =>
    parseOptions([
      '--input',
      'cards.json',
      '--source-updated-at',
      '--source-uri',
      'https://example.org/export.jsonl.gz',
    ]),
  ).toThrow('--source-updated-at requires a value')
})

test('rejects an export date that is not ISO 8601', () => {
  expect(() => parseOptions(['--input', 'cards.json', '--source-updated-at', 'yesterday'])).toThrow(
    '--source-updated-at must be an ISO 8601 date',
  )
})

test('parses the input, output and export metadata', () => {
  expect(
    parseOptions([
      '--input',
      'cards.json',
      '--output',
      'images.sqlite',
      '--source-uri',
      'https://example.org/export.jsonl.gz',
      '--source-updated-at',
      '2026-11-22T22:01:57.207+00:00',
    ]),
  ).toEqual({
    input: 'cards.json',
    output: 'images.sqlite',
    sourceUri: 'https://example.org/export.jsonl.gz',
    sourceUpdatedAt: '2026-11-22T22:01:57.207+00:00',
  })
})

test('builds normal token and face lookups', async () => {
  const cards = [
    {
      id: 'spell-old',
      name: 'Treasure',
      layout: 'normal',
      released_at: '2024-01-01',
      image_uris: { normal: 'https://cards.scryfall.io/normal/spell.jpg' },
    },
    {
      id: 'token-new',
      name: 'Treasure',
      layout: 'token',
      released_at: '2025-01-01',
      image_uris: {
        normal: 'https://cards.scryfall.io/normal/token.jpg',
        art_crop: 'https://cards.scryfall.io/art_crop/token.jpg',
      },
    },
    {
      id: 'two-face',
      name: 'Front // Back',
      layout: 'transform',
      released_at: '2025-02-01',
      card_faces: [
        {
          name: 'Front',
          artist: 'One',
          image_uris: { normal: 'https://cards.scryfall.io/normal/front.jpg' },
        },
        {
          name: 'Back',
          artist: 'Two',
          image_uris: { normal: 'https://cards.scryfall.io/normal/back.jpg' },
        },
      ],
    },
    {
      id: 'adventure',
      name: 'Creature // Adventure',
      layout: 'adventure',
      released_at: '2025-03-01',
      image_uris: { normal: 'https://cards.scryfall.io/normal/adventure.jpg' },
      card_faces: [{ name: 'Creature' }, { name: 'Adventure' }],
    },
    {
      id: 'double-faced-token',
      name: 'Incubator // Phyrexian',
      layout: 'double_faced_token',
      released_at: '2025-04-01',
      card_faces: [
        {
          name: 'Incubator',
          image_uris: { normal: 'https://cards.scryfall.io/normal/incubator.jpg' },
        },
        {
          name: 'Phyrexian',
          image_uris: { normal: 'https://cards.scryfall.io/normal/phyrexian.jpg' },
        },
      ],
    },
  ]

  await withOutput(async (output) => {
    expect((await buildIndex(cards, output, 'fixture', '2025-02-01')).count).toBe(11)
    const { rows, metadata } = readIndex(output)

    const db = new Database(output, { readonly: true })
    try {
      expect(
        db.query("SELECT artist, back_artist FROM card_images WHERE lookup_name = 'front'").get(),
      ).toEqual({ artist: 'One', back_artist: 'Two' })
    } finally {
      db.close()
    }
    expect(rows.get('treasure:0')).toEqual(['https://cards.scryfall.io/normal/spell.jpg', null])
    expect(rows.get('treasure:1')).toEqual(['https://cards.scryfall.io/normal/token.jpg', null])
    expect(rows.get('front:0')).toEqual([
      'https://cards.scryfall.io/normal/front.jpg',
      'https://cards.scryfall.io/normal/back.jpg',
    ])
    expect(rows.get('back:0')).toEqual(['https://cards.scryfall.io/normal/back.jpg', null])
    expect(rows.get('front // back:0')).toEqual([
      'https://cards.scryfall.io/normal/front.jpg',
      'https://cards.scryfall.io/normal/back.jpg',
    ])
    expect(rows.get('creature:0')).toEqual(['https://cards.scryfall.io/normal/adventure.jpg', null])
    expect(rows.get('adventure:0')).toEqual([
      'https://cards.scryfall.io/normal/adventure.jpg',
      null,
    ])
    expect(rows.get('incubator:1')).toEqual([
      'https://cards.scryfall.io/normal/incubator.jpg',
      'https://cards.scryfall.io/normal/phyrexian.jpg',
    ])
    expect(metadata.get('schema_version')).toBe('2')
    expect(metadata.get('source_uri')).toBe('fixture')
    expect(metadata.get('source_updated_at')).toBe('2025-02-01')
    expect(metadata.get('generated_at')).toMatch(/\+00:00$/)
  })
})

test('newest printing wins for a name', async () => {
  const cards = [
    {
      id: 'new-printing',
      name: 'Lightning Bolt',
      layout: 'normal',
      released_at: '2026-11-01',
      image_uris: { normal: 'https://cards.scryfall.io/normal/new.jpg' },
    },
    {
      id: 'old-printing',
      name: 'Lightning Bolt',
      layout: 'normal',
      released_at: '2010-07-01',
      image_uris: { normal: 'https://cards.scryfall.io/normal/old.jpg' },
    },
  ]

  await withOutput(async (output) => {
    expect((await buildIndex(cards, output, 'fixture', '2026-11-01')).count).toBe(1)
    expect(readIndex(output).rows.get('lightning bolt:0')).toEqual([
      'https://cards.scryfall.io/normal/new.jpg',
      null,
    ])
  })
})

test('each token script credits the artist of its chosen printing', async () => {
  const zombie = (id: string, artist: string, color: string, size: string) => ({
    id,
    artist,
    name: 'Zombie',
    layout: 'token',
    type_line: 'Token Creature — Zombie',
    released_at: '2026-01-01',
    image_uris: { normal: id },
    colors: [color],
    power: size,
    toughness: size,
  })
  const scripts = new Map([
    ['small', 'Name:Zombie Token\nManaCost:no cost\nTypes:Creature Zombie\nColors:black\nPT:2/2'],
    ['large', 'Name:Zombie Token\nManaCost:no cost\nTypes:Creature Zombie\nColors:blue\nPT:3/3'],
  ])
  await withOutput(async (output) => {
    await buildIndex(
      [zombie('black.jpg', 'One', 'B', '2'), zombie('blue.jpg', 'Two', 'U', '3')],
      output,
      'fixture',
      '2026-01-01',
      scripts,
    )
    const db = new Database(output, { readonly: true })
    try {
      expect(
        db.query('SELECT script, normal_url, artist FROM token_images ORDER BY script').all(),
      ).toEqual([
        { script: 'large', normal_url: 'blue.jpg', artist: 'Two' },
        { script: 'small', normal_url: 'black.jpg', artist: 'One' },
      ])
    } finally {
      db.close()
    }
  })
})
