#!/usr/bin/env node
// Screenshots Storybook stories at several viewports and writes a contact sheet, for judging a visual change in
// one glance. Needs a running Storybook (`bun run storybook`).
//
//   node scripts/dev/story-shots.mjs decisions board--midgame --viewports desktop,phone
//   node scripts/dev/story-shots.mjs decisions--selection --globals selectionVariant:card\ choices --art
//
//   node scripts/dev/story-shots.mjs board decisions --label after --compare before --sheet
//
// Positional arguments are story ids or id prefixes. Output goes to test-results/story-shots/<label>/, with an
// index.html that lays the shots side by side. `--compare <label>` pairs each shot with the same shot from an
// earlier run and marks the ones whose pixels did not change. `--sheet` also writes sheet-<n>.jpg contact sheets,
// a few shots each, small enough to read as one image. Errors a story logs are printed and kept in errors.json.
// `--at <selector>` shoots the moment that element is visible instead of the resting state, for a state that
// shows only briefly (a turn banner, an entrance):
//
//   node scripts/dev/story-shots.mjs board--turn-start --at '[data-yours]'
/* global window, document, HTMLElement -- page callbacks run in the browser */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { chromium } from '@playwright/test'

const viewports = {
  desktop: { width: 1440, height: 900 },
  laptop: { width: 1280, height: 720 },
  phone: { width: 390, height: 844, deviceScaleFactor: 2, hasTouch: true, isMobile: true },
  landscape: { width: 844, height: 390, deviceScaleFactor: 2, hasTouch: true, isMobile: true },
  tablet: { width: 820, height: 1180, deviceScaleFactor: 2, hasTouch: true, isMobile: true },
}

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    url: { type: 'string', default: process.env.STORYBOOK_URL ?? 'http://127.0.0.1:6006' },
    viewports: { type: 'string', default: 'desktop' },
    globals: { type: 'string', default: '' },
    args: { type: 'string', default: '' },
    label: { type: 'string', default: 'current' },
    out: { type: 'string', default: 'test-results/story-shots' },
    art: { type: 'boolean', default: false },
    wait: { type: 'string', default: '600' },
    at: { type: 'string' },
    compare: { type: 'string' },
    sheet: { type: 'boolean', default: false },
    'per-sheet': { type: 'string', default: '4' },
  },
})

const index = await (await fetch(`${values.url}/index.json`)).json()
const stories = Object.values(index.entries).filter(
  (entry) =>
    entry.type === 'story' &&
    (positionals.length === 0 || positionals.some((prefix) => entry.id.startsWith(prefix))),
)
if (stories.length === 0) {
  throw new Error(`No story id starts with ${positionals.join(', ')}`)
}
const names = values.viewports.split(',')
for (const name of names) {
  // Any other desktop size is named by its dimensions, such as 1280x800.
  const size = /^(\d+)x(\d+)$/.exec(name)
  if (size) {
    viewports[name] ??= { width: Number(size[1]), height: Number(size[2]) }
  }
  if (!viewports[name]) {
    throw new Error(
      `Unknown viewport ${name}; use ${Object.keys(viewports).join(', ')} or a size like 1280x800`,
    )
  }
}

const dir = resolve(values.out, values.label)
mkdirSync(dir, { recursive: true })
const globals = [`cardArt:${values.art ? 'on' : 'off'}`, values.globals].filter(Boolean).join(';')
const browser = await chromium.launch({ channel: 'chromium' })
const shots = []
for (const name of names) {
  const { width, height, ...device } = viewports[name]
  const context = await browser.newContext({
    viewport: { width, height },
    colorScheme: 'dark',
    ...device,
  })
  const page = await context.newPage()
  let errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  // A missing art image logs a 404; that is the fixture, not the story failing.
  page.on(
    'console',
    (message) =>
      message.type() === 'error' &&
      !message.text().startsWith('Failed to load resource') &&
      errors.push(message.text()),
  )
  // The preview assigns its channel once; listen from then so the end of a story's play function is seen.
  await page.addInitScript(() => {
    window.__storyDone = 0
    let channel
    Object.defineProperty(window, '__STORYBOOK_ADDONS_CHANNEL__', {
      configurable: true,
      get: () => channel,
      set: (next) => {
        channel = next
        for (const event of [
          'storyFinished',
          'storyErrored',
          'storyThrewException',
          'playFunctionThrewException',
        ]) {
          next?.on(event, () => (window.__storyDone += 1))
        }
      },
    })
  })
  for (const story of stories) {
    const query = new URLSearchParams({ id: story.id, viewMode: 'story', globals })
    if (values.args) {
      query.set('args', values.args)
    }
    errors = []
    await page.goto(`${values.url}/iframe.html?${query.toString()}`)
    await page.waitForSelector('#storybook-root > *', { timeout: 20_000 })
    if (values.at) {
      // A brief state: shoot once it is visible and its entrance has settled, not at rest.
      // A story that never shows it is shot as it stands, with the miss kept in its errors.
      const shown = await page
        .locator(values.at)
        .first()
        .waitFor({ state: 'visible', timeout: 20_000 })
        .then(() => true)
        .catch(() => false)
      if (shown) {
        await page.waitForTimeout(250)
      } else {
        errors.push(`--at ${values.at}: not visible within 20s`)
      }
    } else {
      await page
        .waitForFunction(() => window.__storyDone > 0, null, { timeout: 20_000 })
        .catch(() => {})
      await page.evaluate(() => document.fonts.ready)
      await page.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => {})
      // A story's play function may leave a dialog open or a control hovered; show the resting state.
      await page.waitForTimeout(Number(values.wait))
      await page.keyboard.press('Escape')
      await page.evaluate(() =>
        document.querySelectorAll('dialog[open]').forEach((dialog) => dialog.close()),
      )
      await page.mouse.move(0, 0)
      await page.evaluate(
        () => document.activeElement instanceof HTMLElement && document.activeElement.blur(),
      )
      await page.waitForTimeout(250)
    }
    const file = `${story.id}@${name}.png`
    await page.screenshot({ path: join(dir, file) })
    const shot = { file, title: `${story.title} / ${story.name}`, viewport: name, width, errors }
    if (values.compare) {
      const earlier = resolve(values.out, values.compare, file)
      shot.earlier = existsSync(earlier) ? `../${values.compare}/${file}` : undefined
      shot.unchanged = Boolean(shot.earlier) && digest(earlier) === digest(join(dir, file))
    }
    shots.push(shot)
    console.log(`${join(dir, file)}${shot.unchanged ? ' (unchanged)' : ''}`)
    for (const error of errors) {
      console.log(`  error: ${error.split('\n')[0]}`)
    }
  }
  await context.close()
}

writeFileSync(
  join(dir, 'errors.json'),
  JSON.stringify(
    Object.fromEntries(
      shots.filter((shot) => shot.errors.length).map((shot) => [shot.file, shot.errors]),
    ),
    null,
    2,
  ),
)
const figure = (shot) => {
  // Phones stay legible at 320px, so two pairs share a sheet row.
  const width = shot.width < 600 ? 320 : Math.min(shot.width, shot.earlier ? 640 : 720)
  const img = (src, caption) =>
    `<div><img src="${src}" style="width:${width}px"><small>${caption}</small></div>`
  const pair = shot.earlier
    ? img(shot.earlier, values.compare) + img(shot.file, values.label)
    : img(shot.file, values.label)
  const mark = shot.unchanged ? ' · unchanged' : ''
  const errors = shot.errors.length ? ` · ${shot.errors.length} error(s)` : ''
  return `<figure data-unchanged="${shot.unchanged ?? false}"><figcaption>${shot.title} · ${shot.viewport}${mark}${errors}</figcaption><div class="pair">${pair}</div></figure>`
}
const page = (title, list) => `<!doctype html><meta charset="utf-8"><title>${title}</title>
<style>body{margin:16px;background:#111;color:#ddd;font:13px/1.4 system-ui}main{display:flex;flex-wrap:wrap;gap:20px;align-items:flex-start}
figure{margin:0}.pair{display:flex;gap:8px}img{display:block;height:auto;border:1px solid #333}small{color:#888}
figcaption{margin-bottom:6px;color:#ccc}figure[data-unchanged=true]{opacity:.45}</style>
<main>${list.map(figure).join('\n')}</main>`
writeFileSync(join(dir, 'index.html'), page(`Story shots: ${values.label}`, shots))
console.log(join(dir, 'index.html'))

if (values.sheet) {
  // Changed shots first: an unchanged one only proves the change stayed where it was meant to.
  const ordered = [
    ...shots.filter((shot) => !shot.unchanged),
    ...shots.filter((shot) => shot.unchanged),
  ]
  const per = Number(values['per-sheet'])
  const context = await browser.newContext({ viewport: { width: 1360, height: 900 } })
  const sheet = await context.newPage()
  for (let start = 0, n = 1; start < ordered.length; start += per, n += 1) {
    const html = join(dir, `sheet-${n}.html`)
    writeFileSync(html, page(`Sheet ${n}`, ordered.slice(start, start + per)))
    await sheet.goto(`file://${html}`)
    await sheet.waitForLoadState('load')
    await sheet.screenshot({
      path: join(dir, `sheet-${n}.jpg`),
      fullPage: true,
      type: 'jpeg',
      quality: 80,
    })
    console.log(join(dir, `sheet-${n}.jpg`))
  }
  await context.close()
}
await browser.close()

function digest(file) {
  return createHash('sha1').update(readFileSync(file)).digest('hex')
}
