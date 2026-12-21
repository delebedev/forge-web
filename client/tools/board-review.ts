import { randomUUID } from 'node:crypto'
import { mkdir, readdir, readFile, stat, unlink, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import type { Connect, Plugin } from 'vite'
import { REVIEW_PUZZLE_IDS } from '../src/features/dev/interaction-catalogue'

const MAX_BYTES = 24 * 1024 * 1024
const keep = 12
const momentName = /^[0-9a-f-]{36}\.json$/

// This store belongs to the person running the review server. Only an explicit
// save writes a file. A link can read a single moment, never browse the directory.
async function save(dir: string, req: Connect.IncomingMessage) {
  const chunks: Buffer[] = []
  let bytes = 0
  for await (const chunk of req) {
    bytes += chunk.length
    if (bytes > MAX_BYTES) {
      throw new Error('Moment too large')
    }
    chunks.push(chunk)
  }
  const body = Buffer.concat(chunks)
  const parsed = JSON.parse(body.toString('utf8'))
  if (
    !Array.isArray(parsed?.batches) ||
    !parsed.batches.length ||
    !Number.isInteger(parsed.review?.turn) ||
    typeof parsed.label !== 'string' ||
    parsed.source !== 'board-review'
  ) {
    throw new Error('Invalid moment')
  }
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const id = randomUUID()
  await writeFile(join(dir, id + '.json'), body, { flag: 'wx', mode: 0o600 })
  const files = (await readdir(dir)).filter((name) => momentName.test(name))
  const ages = await Promise.all(
    files.map(async (name) => {
      const file = join(dir, name)
      return { file, time: (await stat(file)).mtimeMs }
    }),
  )
  for (const { file } of ages.sort((a, b) => b.time - a.time).slice(keep)) {
    await unlink(file)
  }
  return id
}

export function reviewMoments(dir: string): Connect.NextHandleFunction {
  return async (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Content-Type', 'application/json')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    const site = req.headers['sec-fetch-site']
    if (site && site !== 'same-origin' && site !== 'none') {
      res.writeHead(403).end()
      return
    }
    const file = req.url?.slice(1) ?? ''
    if (req.method === 'GET' && momentName.test(file)) {
      try {
        res.end(await readFile(join(dir, file)))
      } catch {
        res.writeHead(404).end()
      }
      return
    }
    if (
      req.method !== 'POST' ||
      file ||
      req.headers['content-type'] !== 'application/json' ||
      !req.headers.origin ||
      !['http://', 'https://'].some((scheme) => req.headers.origin === scheme + req.headers.host)
    ) {
      res.writeHead(403).end()
      return
    }
    try {
      const id = await save(dir, req)
      res.writeHead(201).end(JSON.stringify({ id }))
    } catch {
      res.writeHead(400).end()
    }
  }
}

/** Same routes on a development server and the opt-in, built phone preview. */
export function boardReview(): Plugin {
  const moments = reviewMoments(
    process.env['FORGE_WEB_REVIEW_DIR'] || join(homedir(), '.cache', 'forge-web', 'moments'),
  )
  return {
    name: 'forge-web-board-review',
    apply: (_, env) => env.mode === 'board-review',
    async generateBundle() {
      for (const id of REVIEW_PUZZLE_IDS) {
        const name = id + '.pzl'
        const source = await readFile(
          new URL('../../leyline/data/puzzles/' + name, import.meta.url),
        )
        this.emitFile({ type: 'asset', fileName: 'dev/puzzles/' + name, source })
      }
    },
    configureServer(server) {
      server.middlewares.use('/dev/moments', moments)
    },
    configurePreviewServer(server) {
      const dir = resolve(server.config.root, server.config.build.outDir)
      server.middlewares.use('/dev/moments', moments)
      server.middlewares.use((req, res, next) => {
        const url = req.url?.split('?')[0]
        if (!url || req.method !== 'GET') {
          return next()
        }
        if (/^\/dev\/puzzles\/[\w-]+\.pzl$/.test(url)) {
          res.setHeader('Content-Type', 'text/plain; charset=utf-8')
          return void readFile(join(dir, url)).then((data) => res.end(data), next)
        }
        if (!/^\/dev\/(board|game|puzzle\/[\w-]+)$/.test(url)) {
          return next()
        }
        res.setHeader('Content-Type', 'text/html; charset=utf-8')
        readFile(join(dir, 'private.html')).then((data) => res.end(data), next)
      })
    },
  }
}
