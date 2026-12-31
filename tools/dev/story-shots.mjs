#!/usr/bin/env node
// Screenshots Storybook stories at several viewports and writes a contact sheet, for judging a visual change in
// one glance. Needs a running Storybook (`bun run storybook`).
//
//   node tools/dev/story-shots.mjs decisions board--midgame --viewports desktop,phone
//   node tools/dev/story-shots.mjs decisions--selection --globals selectionVariant:card\ choices --art
//
//   node tools/dev/story-shots.mjs board decisions --label after --compare before --sheet
//
// Positional arguments are story ids or id prefixes. Output goes to test-results/story-shots/<label>/, with an
// index.html that lays the shots side by side. `--compare <label>` pairs each shot with the same shot from an
// earlier run and marks the ones whose pixels did not change. `--sheet` also writes sheet-<n>.jpg contact sheets,
// a few shots each, small enough to read as one image. Errors a story logs are printed and kept in errors.json.
// `--at <selector>` shoots the moment that element is visible instead of the resting state, for a state that
// shows only briefly (a turn banner, an entrance):
//
//   node tools/dev/story-shots.mjs board--turn-start --at '[data-yours]'
/* global window, document, HTMLElement -- page callbacks run in the browser */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { chromium, expect } from '@playwright/test'
import {
  comparisonProfiles,
  deviceProfile,
  deviceProfiles,
  deviceViews,
  usableHeight,
} from '../../.storybook/device-profiles.mts'
import { deviceContext } from './story-browser.mts'
import { gameplaySheet, gameplayShots } from './gameplay-shots.mjs'

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    url: { type: 'string', default: process.env.STORYBOOK_URL ?? 'http://127.0.0.1:6006' },
    viewports: { type: 'string' },
    gameplay: { type: 'boolean', default: false },
    'device-view': { type: 'string', default: 'realistic' },
    'device-cutout': { type: 'string', default: 'left' },
    'tablet-offset': { type: 'string', default: 'profile' },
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
const entries = Object.values(index.entries).filter((entry) => entry.type === 'story')
const matches = (id) =>
  positionals.length === 0 || positionals.some((prefix) => id.startsWith(prefix))
const rows = values.gameplay
  ? gameplayShots.filter(({ key, id }) => matches(key) || matches(id))
  : []
// Exact IDs can use the same device sheet without joining the default smoke set.
if (values.gameplay) {
  for (const id of positionals) {
    const story = entries.find((entry) => entry.id === id)
    if (story && !rows.some((row) => row.id === id)) {
      rows.push({ key: id, id, title: story.name, witness: values.at ?? '.tabletop-surface' })
    } else if (
      !story &&
      !gameplayShots.some((row) => row.key.startsWith(id) || row.id.startsWith(id))
    ) {
      throw new Error(`Unknown gameplay row or board story: ${id}`)
    }
  }
}
const stories = values.gameplay
  ? rows.map(({ id }) => {
      const story = entries.find((entry) => entry.id === id)
      if (!story) {
        throw new Error(`Storybook has no ${id} for the gameplay comparison`)
      }
      return story
    })
  : entries.filter(({ id }) => matches(id))
if (stories.length === 0) {
  throw new Error(`No story id or comparison row starts with ${positionals.join(', ')}`)
}
// Keep the compact modes on either side of the smallest wide table.
const boundary = new Map([
  ['919x590', 'reach'],
  ['920x590', 'table'],
  ['920x589', 'landscape'],
])
const names = (values.viewports ?? (values.gameplay ? comparisonProfiles.join(',') : 'desktop'))
  .split(',')
  .flatMap((name) => (name === 'boundary' ? [...boundary.keys()] : [name]))
const profiles = names.map((id) => {
  const known = deviceProfile(id)
  if (known) {
    return {
      id,
      ...known,
      height: usableHeight(known, values['tablet-offset'] === 'zero'),
    }
  }
  const size = /^(\d+)x(\d+)$/.exec(id)
  if (size) {
    const screen = { width: Number(size[1]), height: Number(size[2]) }
    return { id, name: id, screen, height: screen.height }
  }
  throw new Error(
    `Unknown viewport ${id}; use ${Object.keys(deviceProfiles).join(', ')} or a size like 1280x800`,
  )
})
if (
  !deviceViews.includes(values['device-view']) ||
  !['left', 'right'].includes(values['device-cutout']) ||
  !['profile', 'zero'].includes(values['tablet-offset'])
) {
  throw new Error(
    'Use --device-view realistic|debug|unobstructed, --device-cutout left|right and --tablet-offset profile|zero',
  )
}

const dir = resolve(values.out, values.label)
mkdirSync(dir, { recursive: true })
const globals = [
  `cardArt:${values.art ? 'on' : 'off'}`,
  `deviceView:${values['device-view']}`,
  `deviceCutout:${values['device-cutout']}`,
  `deviceOffset:${values['tablet-offset']}`,
  values.globals,
]
  .filter(Boolean)
  .join(';')
const browser = await chromium.launch({ channel: 'chromium' })
const shots = []
for (const profile of profiles) {
  const name = profile.id
  const context = await browser.newContext(deviceContext(profile))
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
    window.__storyDone = ''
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
          next?.on(event, (detail) => {
            window.__storyDone = event === 'storyFinished' ? (detail?.status ?? event) : event
          })
        }
      },
    })
  })
  for (const story of stories) {
    const query = new URLSearchParams({
      id: story.id,
      viewMode: 'story',
      globals: `${globals};deviceProfile:${profile.id}`,
    })
    if (values.args) {
      query.set('args', values.args)
    }
    errors = []
    await page.goto(`${values.url}/iframe.html?${query.toString()}`)
    await page.waitForSelector('#storybook-root > *', { timeout: 20_000 })
    const row = rows.find(({ id }) => id === story.id)
    if (row) {
      // A comparison row captures its actual decision, including any open tray.
      try {
        const done = await page.waitForFunction(() => window.__storyDone, null, { timeout: 20_000 })
        expect(await done.jsonValue(), story.id).toBe('success')
        await page.evaluate(() => document.fonts.ready)
        await page.evaluate(() => {
          if (document.activeElement instanceof HTMLElement) {
            document.activeElement.blur()
          }
        })
        if (row.open) {
          const opener = page.locator(row.open).first()
          if (profile.touchDevice) {
            await opener.tap()
          } else {
            await opener.click()
          }
        }
        await page.waitForTimeout(Number(values.wait))
        const witness = page.locator(row.witness).first()
        await expect(witness).toBeVisible({ timeout: 2_000 })
        await expect(witness).toBeInViewport({ timeout: 2_000 })
        if (row.count !== undefined) {
          await expect(page.locator(row.countSelector ?? row.witness)).toHaveCount(row.count)
        }
        const expectedLayout = boundary.get(name)
        if (expectedLayout) {
          await expect(page.locator('.tabletop-surface')).toHaveAttribute(
            'data-layout',
            expectedLayout,
          )
        }
        if (profile.installed) {
          await expect(page.locator('.tabletop-surface')).toHaveAttribute('data-installed', 'true')
        }
      } catch (error) {
        errors.push(error.message)
      }
    } else if (values.at) {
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
        .waitForFunction(() => window.__storyDone, null, { timeout: 20_000 })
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
    await page.screenshot({ path: join(dir, file), scale: values.gameplay ? 'css' : 'device' })
    const shot = {
      id: story.id,
      file,
      title: `${story.title} / ${story.name}`,
      viewport: name,
      width: profile.screen.width,
      errors,
    }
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
const indexPath = join(dir, 'index.html')
const view = values['device-view']
const details = [
  view[0].toUpperCase() + view.slice(1) + ' view',
  profiles.some(({ id }) => id === 'iphone') && `iPhone cutout on ${values['device-cutout']}`,
  profiles.some(({ id }) => id === 'ipad') &&
    values['tablet-offset'] === 'zero' &&
    'iPad zero-height-offset control',
].filter(Boolean)
writeFileSync(
  indexPath,
  values.gameplay
    ? gameplaySheet(rows, profiles, shots, details.join(' · '))
    : page(`Story shots: ${values.label}`, shots),
)
console.log(indexPath)

if (values.gameplay) {
  const context = await browser.newContext({ viewport: { width: 1512, height: 900 } })
  const sheet = await context.newPage()
  await sheet.goto(`file://${indexPath}`)
  await sheet.screenshot({
    path: join(dir, 'gameplay.jpg'),
    fullPage: true,
    type: 'jpeg',
    quality: 88,
  })
  console.log(join(dir, 'gameplay.jpg'))
  await context.close()
} else if (values.sheet) {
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
if (values.gameplay && shots.some(({ errors }) => errors.length)) {
  process.exitCode = 1
}

function digest(file) {
  return createHash('sha1').update(readFileSync(file)).digest('hex')
}
