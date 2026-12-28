import { describe, expect, test } from 'bun:test'
import { randomBytes } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmdirSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { RollingLogFile, abbreviateLogger, formatLogLine } from './log.ts'

const DAY_MS = 86_400_000

describe('formatLogLine', () => {
  test('matches the Logback layout, including padding and key-value pairs', () => {
    const time = Date.parse('2026-11-25T14:52:18.853Z')
    expect(
      formatLogLine(
        time,
        'WARN',
        'forge.web.server.cards.CardImageIndex',
        'Card image lookup failed',
        {
          event: 'card_image.lookup_failed',
          card_name: 'nope',
          token: false,
        },
        undefined,
        'abcdef1',
      ),
    ).toBe(
      '2026-11-25T14:52:18.853Z WARN  f.web.server.cards.CardImageIndex release=abcdef1 - Card image lookup failed event="card_image.lookup_failed" card_name="nope" token="false"\n',
    )
    expect(
      formatLogLine(
        Date.parse('2026-11-25T14:52:05.000Z'),
        'INFO',
        'io.ktor.server.Application',
        'Responding',
        {},
        undefined,
        'unknown',
      ),
    ).toBe(
      '2026-11-25T14:52:05.000Z INFO  io.ktor.server.Application release=unknown - Responding \n',
    )
  })

  test('abbreviates logger names like %logger{36}', () => {
    expect(
      abbreviateLogger('org.flywaydb.core.internal.schemahistory.JdbcTableSchemaHistory'),
    ).toBe('o.f.c.i.s.JdbcTableSchemaHistory')
    expect(abbreviateLogger('org.flywaydb.core.internal.command.DbMigrate')).toBe(
      'o.f.core.internal.command.DbMigrate',
    )
    expect(abbreviateLogger('io.ktor.server.Application')).toBe('io.ktor.server.Application')
  })

  test('appends the error after the line', () => {
    const line = formatLogLine(0, 'ERROR', 'x', 'failed', {}, new Error('boom'), 'r')
    expect(line.split('\n')[1]).toBe('Error: boom')
    expect(line).toContain('\n\tat ')
  })
})

describe('RollingLogFile', () => {
  test('archives at the size limit and at the UTC day boundary', () => {
    const directory = mkdtempSync(join(tmpdir(), 'forge-web-log-'))
    let now = Date.parse('2026-11-25T23:59:00Z')
    const log = new RollingLogFile(directory, () => now, 20)
    log.write('first line 0123456789\n')
    log.write('second\n')
    now += 2 * 60_000
    log.write('third\n')
    log.close()
    expect(readdirSync(directory).sort()).toEqual([
      'forge-web.2026-11-25.0.log.gz',
      'forge-web.2026-11-25.1.log.gz',
      'forge-web.log',
    ])
    expect(
      gunzipSync(readFileSync(join(directory, 'forge-web.2026-11-25.0.log.gz'))).toString(),
    ).toBe('first line 0123456789\n')
    expect(
      gunzipSync(readFileSync(join(directory, 'forge-web.2026-11-25.1.log.gz'))).toString(),
    ).toBe('second\n')
    expect(readFileSync(join(directory, 'forge-web.log'), 'utf8')).toBe('third\n')
  })

  test('a file left from an earlier day rolls over on its first write', () => {
    const directory = mkdtempSync(join(tmpdir(), 'forge-web-log-'))
    const file = join(directory, 'forge-web.log')
    writeFileSync(file, 'old\n')
    const yesterday = new Date(Date.parse('2026-11-24T12:00:00Z'))
    utimesSync(file, yesterday, yesterday)
    const log = new RollingLogFile(directory, () => Date.parse('2026-11-25T01:00:00Z'))
    log.write('new\n')
    log.close()
    expect(existsSync(join(directory, 'forge-web.2026-11-24.0.log.gz'))).toBe(true)
    expect(readFileSync(file, 'utf8')).toBe('new\n')
  })

  test('a failed archive keeps the file open, and a later write archives it', () => {
    const directory = mkdtempSync(join(tmpdir(), 'forge-web-log-'))
    const now = Date.parse('2026-11-25T12:00:00Z')
    const log = new RollingLogFile(directory, () => now, 10)
    log.write('first line\n')
    const blocked = join(directory, 'forge-web.2026-11-25.0.log.gz.tmp')
    mkdirSync(blocked)
    expect(() => log.write('second\n')).toThrow()
    rmdirSync(blocked)
    log.write('third\n')
    log.close()
    expect(
      gunzipSync(readFileSync(join(directory, 'forge-web.2026-11-25.0.log.gz'))).toString(),
    ).toBe('first line\n')
    expect(readFileSync(join(directory, 'forge-web.log'), 'utf8')).toBe('third\n')
  })

  test('a rollover keeps what another server appends during the compression', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'forge-web-log-'))
    const file = join(directory, 'forge-web.log')
    const size = 8 * 1024 * 1024
    writeFileSync(file, randomBytes(size))
    Bun.spawn(
      ['sh', '-c', 'for i in $(seq 12); do echo "other $i" >> "$0"; sleep 0.01; done', file],
      { stdout: 'ignore' },
    )
    while (statSync(file).size === size) {
      await Bun.sleep(1)
    }
    const log = new RollingLogFile(directory, Date.now, 1024)
    log.write('own\n')
    log.close()
    const [archive] = readdirSync(directory).filter((name) => name.endsWith('.gz'))
    const archived = gunzipSync(readFileSync(join(directory, archive!))).toString('latin1')
    let lines: string
    do {
      await Bun.sleep(20)
      lines = archived + readFileSync(file, 'utf8')
    } while (!lines.includes('other 12\n'))
    expect(lines.match(/other \d+\n/g)).toHaveLength(12)
    expect(lines).toContain('own\n')
  })

  test('startup removes archives older than seven days', () => {
    const directory = mkdtempSync(join(tmpdir(), 'forge-web-log-'))
    const now = Date.parse('2026-11-25T12:00:00Z')
    const day = (offset: number) => new Date(now - offset * DAY_MS).toISOString().slice(0, 10)
    for (const offset of [1, 7, 8]) {
      writeFileSync(join(directory, `forge-web.${day(offset)}.0.log.gz`), 'x')
    }
    new RollingLogFile(directory, () => now).close()
    expect(readdirSync(directory).sort()).toEqual([
      `forge-web.${day(7)}.0.log.gz`,
      `forge-web.${day(1)}.0.log.gz`,
      'forge-web.log',
    ])
  })
})

describe('configureLogging', () => {
  test('a log directory that cannot be created leaves stdout logging running', () => {
    // A regular file as a path component fails even for root, unlike a permission change.
    const blocker = join(mkdtempSync(join(tmpdir(), 'forge-web-log-')), 'not-a-directory')
    writeFileSync(blocker, '')
    const directory = join(blocker, 'logs')
    const script = `
      import { Logger, configureLogging } from ${JSON.stringify(join(import.meta.dir, 'log.ts'))}
      configureLogging({ directory: ${JSON.stringify(directory)} })
      new Logger('probe').info('still logging')
    `
    const run = Bun.spawnSync(['bun', '-e', script])
    const stdout = run.stdout.toString()
    expect(run.exitCode).toBe(0)
    expect(stdout).toContain('WARN  forge.web.server.Logging')
    expect(stdout).toContain('File logging disabled')
    expect(stdout).toContain('INFO  probe')
    expect(existsSync(directory)).toBe(false)
  })
})
