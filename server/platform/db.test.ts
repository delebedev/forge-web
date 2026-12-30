import { Database } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { flywayChecksum, javaInstant, migrate, openPlayerDatabase, parseInstant } from './db.ts'
import { migrationScripts } from './resources.ts'

const databaseFile = () => join(mkdtempSync(join(tmpdir(), 'forge-web-db-')), 'player.db')

describe('instants', () => {
  test('format like Instant.toString()', () => {
    expect(javaInstant(Date.parse('2026-11-25T14:52:56.870Z'))).toBe('2026-11-25T14:52:56.870Z')
    expect(javaInstant(Date.parse('2026-11-25T14:52:56.000Z'))).toBe('2026-11-25T14:52:56Z')
  })

  test('parse stored values with microseconds or without a fraction', () => {
    expect(parseInstant('2026-11-25T14:52:56.877425Z')).toBe(Date.parse('2026-11-25T14:52:56.877Z'))
    expect(parseInstant('2026-11-25T14:52:56Z')).toBe(Date.parse('2026-11-25T14:52:56.000Z'))
  })
})

describe('migrate', () => {
  test('a fresh database records Flyway history the previous server accepts', () => {
    const db = openPlayerDatabase(databaseFile())
    const rows = db
      .query(
        'SELECT installed_rank, version, description, type, script, checksum, installed_by, success FROM flyway_schema_history',
      )
      .all()
    expect(rows).toHaveLength(15)
    expect(rows[0]).toEqual({
      installed_rank: 1,
      version: '1',
      description: 'product schema',
      type: 'SQL',
      script: 'V1__product_schema.sql',
      checksum: -804907241,
      installed_by: '',
      success: 1,
    })
    // Checksums Flyway computed for the same scripts.
    expect(migrationScripts.map((script) => flywayChecksum(script.sql))).toEqual([
      -804907241, -1746738572, -774043303, -1843266107, -1295234804, 874364225, 1613305339,
      -1503855439, -410657886, -107026384, -601604119, 92988820, 2104146210, -1976917782,
      -1804428292,
    ])
    expect(
      db
        .query("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'roadmap_%'")
        .all(),
    ).toEqual([])
    expect(db.query('PRAGMA foreign_keys').get()).toEqual({ foreign_keys: 1 })
    db.close()
    openPlayerDatabase(databaseFile()).close()
  })

  test('a failed first start leaves an empty database that the next start initializes', () => {
    const db = new Database(':memory:')
    const broken = [...migrationScripts.slice(0, 3), { script: 'V4__broken.sql', sql: 'NOT SQL' }]
    expect(() => migrate(db, broken)).toThrow()
    expect(db.query("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table'").get()).toEqual({
      n: 0,
    })
    migrate(db)
    expect(db.query('SELECT COUNT(*) AS n FROM flyway_schema_history').get()).toEqual({ n: 15 })
  })

  test('reopening a current database applies nothing', () => {
    const file = databaseFile()
    openPlayerDatabase(file).close()
    const db = openPlayerDatabase(file)
    expect(db.query('SELECT COUNT(*) AS n FROM flyway_schema_history').get()).toEqual({ n: 15 })
    db.close()
  })

  test('a database at an older version applies only the newer scripts and keeps match_outcomes', () => {
    const db = new Database(':memory:')
    migrate(db, migrationScripts.slice(0, 10))
    db.run("INSERT INTO decks (deck_id, player_id, name) VALUES ('d1', 'p1', 'Kept')")
    db.run(
      "INSERT INTO decks (deck_id, player_id, name, updated_at) VALUES ('d2', 'p1', 'Timed', '2026-09-01T10:00:00Z')",
    )
    db.run(
      "INSERT INTO match_outcomes (match_id, started_at, release, mode, public_match) VALUES ('m1', '2026-11-25T14:52:56Z', 'r1', 'play', 0)",
    )
    migrate(db)
    const rows = db
      .query(
        'SELECT installed_rank, version, script FROM flyway_schema_history ORDER BY installed_rank',
      )
      .all()
    expect(rows).toHaveLength(15)
    expect(rows.at(-1)).toEqual({
      installed_rank: 15,
      version: '15',
      script: 'V15__letter_recipients.sql',
    })
    expect(
      db.query("SELECT COUNT(*) AS n FROM sqlite_master WHERE name = 'match_outcomes'").get(),
    ).toEqual({ n: 1 })
    expect(db.query('SELECT match_id, release, mode FROM match_outcomes').all()).toEqual([
      { match_id: 'm1', release: 'r1', mode: 'play' },
    ])
    expect(db.query('SELECT name, updated_at FROM decks ORDER BY deck_id').all()).toEqual([
      { name: 'Kept', updated_at: '' },
      { name: 'Timed', updated_at: '2026-09-01T10:00:00Z' },
    ])
  })

  test('a failed upgrade leaves the database at its previous version', () => {
    const db = new Database(':memory:')
    migrate(db, migrationScripts.slice(0, 10))
    const broken = [...migrationScripts.slice(0, 10), { script: 'V11__broken.sql', sql: 'NOT SQL' }]
    expect(() => migrate(db, broken)).toThrow()
    expect(db.query('SELECT MAX(version + 0) AS v FROM flyway_schema_history').get()).toEqual({
      v: 10,
    })
    migrate(db)
    expect(db.query('SELECT COUNT(*) AS n FROM flyway_schema_history').get()).toEqual({ n: 15 })
  })

  test('dropping the roadmap removes its items and votes and keeps accounts', () => {
    const db = new Database(':memory:')
    migrate(db, migrationScripts.slice(0, 13))
    const playerId = crypto.randomUUID()
    db.run(
      "INSERT INTO web_players (player_id, email, created_at) VALUES (?, 'player@example.test', '2026-01-01T00:00:00Z')",
      [playerId],
    )
    db.run("INSERT INTO roadmap_votes (item_id, player_id) VALUES ('play-stability', ?)", [
      playerId,
    ])
    expect(db.query('SELECT COUNT(*) AS n FROM roadmap_votes').get()).toEqual({ n: 1 })
    migrate(db)
    expect(
      db
        .query("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'roadmap_%'")
        .all(),
    ).toEqual([])
    expect(db.query('SELECT player_id FROM web_players').all()).toEqual([{ player_id: playerId }])
    expect(db.query('SELECT MAX(version + 0) AS v FROM flyway_schema_history').get()).toEqual({
      v: 15,
    })
  })

  test('letters keep their order, read state and account when they can go to a browser', () => {
    const db = new Database(':memory:')
    db.run('PRAGMA foreign_keys = ON')
    migrate(db, migrationScripts.slice(0, 14))
    for (const player of ['p1', 'p2']) {
      db.run(
        "INSERT INTO web_players (player_id, email, created_at) VALUES (?, ? || '@example.test', '2026-01-01T00:00:00Z')",
        [player, player],
      )
    }
    // Ids and times sort against the order the letters were sent in, and 'gone' leaves a gap.
    for (const [id, player, created, read] of [
      ['z', 'p1', '2026-01-04T00:00:00Z', null],
      ['gone', 'p1', '2026-01-03T00:00:00Z', null],
      ['m', 'p1', '2026-01-02T00:00:00Z', '2026-01-05T00:00:00Z'],
      ['b', 'p2', '2026-01-02T00:00:00Z', null],
      ['a', 'p1', '2026-01-01T00:00:00Z', null],
    ] as const) {
      db.run(
        "INSERT INTO player_letters (id, player_id, title, body, flavor, created_at, read_at) VALUES (?, ?, 'Title', 'Body', 'Flavor', ?, ?)",
        [id, player, created, read],
      )
    }
    db.run("DELETE FROM player_letters WHERE id = 'gone'")
    const letters = () =>
      db
        .query(
          'SELECT rowid AS n, id, player_id, title, body, flavor, created_at, read_at FROM player_letters ORDER BY rowid',
        )
        .all()
    const before = letters()
    expect(before).toHaveLength(4)

    migrate(db)
    expect(letters()).toEqual(before)
    expect(db.query('SELECT DISTINCT device_id, expires_at FROM player_letters').all()).toEqual([
      { device_id: null, expires_at: null },
    ])
    db.run("DELETE FROM web_players WHERE player_id = 'p1'")
    expect(db.query('SELECT id FROM player_letters').all()).toEqual([{ id: 'b' }])
  })

  test('refuses a database at a newer version, with a failed migration, or without history', () => {
    const failed = new Database(':memory:')
    migrate(failed)
    failed.run('UPDATE flyway_schema_history SET success = 0 WHERE version = 4')
    expect(() => migrate(failed)).toThrow('failed migration (version 4)')

    const newer = new Database(':memory:')
    migrate(newer)
    newer.run(
      "INSERT INTO flyway_schema_history (installed_rank, version, description, type, script, checksum, installed_by, execution_time, success) VALUES (16, '16', 'next', 'SQL', 'V16__next.sql', 0, '', 0, 1)",
    )
    expect(() => migrate(newer)).toThrow(
      'Schema history ends at version 16; this server requires 15',
    )

    const unmanaged = new Database(':memory:')
    unmanaged.run('CREATE TABLE decks (deck_id TEXT)')
    expect(() => migrate(unmanaged)).toThrow('non-empty schema without a schema history table')
  })
})
