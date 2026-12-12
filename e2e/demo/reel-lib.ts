/**
 * Human-paced helpers for the demo reel (see scripts/dev/demo-reel.ts).
 *
 * Only roles, accessible names and the documented data attributes of
 * docs/e2e-selectors.md select anything. Pointer targets come from the
 * located element's own box at click time, never from fixed coordinates.
 */
import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import {
  expect,
  type Browser,
  type BrowserContext,
  type Locator,
  type Page,
} from '@playwright/test'

export type Profile = {
  name: 'desktop' | 'phone'
  viewport: { width: number; height: number }
  touch: boolean
  /** Device pixel ratio; video frames are recorded at viewport x this. */
  scale: number
}

export const PROFILES: Record<Profile['name'], Profile> = {
  desktop: { name: 'desktop', viewport: { width: 1440, height: 900 }, touch: false, scale: 1 },
  phone: { name: 'phone', viewport: { width: 390, height: 844 }, touch: true, scale: 2 },
}

/** Pace knobs, milliseconds. A viewer must be able to read each prompt before it is answered. */
export const PACE = {
  /** Look at a new prompt or board before touching it. */
  read: 1800,
  /** Pointer hovers over a control before the click. */
  aim: 500,
  /** Linger on the result of a decision. */
  settle: 1400,
  /** Wait between small repeated clicks (one card among several). */
  step: 700,
}

export const hideArt = process.env['REEL_HIDE_ART'] === '1'

const REPO = join(import.meta.dirname, '..', '..')
const PUZZLE_DIRS = [
  join(REPO, 'e2e', 'demo', 'puzzles'),
  join(REPO, 'e2e', 'fixtures'),
  join(REPO, 'leyline', 'data', 'puzzles'),
]

export function puzzleText(id: string): string {
  for (const dir of PUZZLE_DIRS) {
    const file = join(dir, `${id}.pzl`)
    if (existsSync(file)) {
      return readFileSync(file, 'utf8')
    }
  }
  throw new Error(`No puzzle named ${id} in ${PUZZLE_DIRS.join(', ')}`)
}

/** Pointer and tap indicators plus the lower-third caption, drawn above the app in every document. */
const OVERLAY = `
(() => {
  const mount = () => {
    if (document.getElementById('reel-overlay')) return
    const root = document.createElement('div')
    root.id = 'reel-overlay'
    root.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483647;overflow:hidden'
    root.innerHTML = '<div id="reel-cursor" style="position:absolute;left:-40px;top:-40px;width:22px;height:22px;margin:-11px 0 0 -11px;border-radius:50%;background:rgba(255,255,255,.35);border:2px solid #fff;box-shadow:0 0 0 2px rgba(0,0,0,.55);transition:transform .08s"></div>'
      + '<div id="reel-caption" style="position:absolute;left:0;bottom:0;max-width:92%;padding:10px 18px;font:600 20px/1.2 system-ui,sans-serif;color:#fff;background:linear-gradient(90deg,rgba(0,0,0,.82),rgba(0,0,0,.55));border-top-right-radius:10px;opacity:0;transition:opacity .35s"></div>'
    document.documentElement.appendChild(root)
    const cursor = root.querySelector('#reel-cursor')
    const move = (x, y) => { cursor.style.left = x + 'px'; cursor.style.top = y + 'px' }
    const ripple = (x, y, color) => {
      const dot = document.createElement('div')
      dot.style.cssText = 'position:absolute;left:' + x + 'px;top:' + y + 'px;width:16px;height:16px;margin:-8px 0 0 -8px;border-radius:50%;border:3px solid ' + color + ';transition:transform .5s ease-out,opacity .5s ease-out;opacity:.9'
      root.appendChild(dot)
      requestAnimationFrame(() => { dot.style.transform = 'scale(4)'; dot.style.opacity = '0' })
      setTimeout(() => dot.remove(), 600)
    }
    addEventListener('mousemove', (e) => move(e.clientX, e.clientY), true)
    addEventListener('mousedown', (e) => { cursor.style.transform = 'scale(.7)'; ripple(e.clientX, e.clientY, '#ffd34d') }, true)
    addEventListener('mouseup', () => { cursor.style.transform = '' }, true)
    addEventListener('touchstart', (e) => { const t = e.touches[0]; if (t) ripple(t.clientX, t.clientY, '#4dd2ff') }, true)
    window.__reelCaption = (text) => {
      const el = root.querySelector('#reel-caption')
      if (!text) { el.style.opacity = '0'; return }
      el.textContent = text
      el.style.opacity = '1'
    }
    if (window.__reelTouch) cursor.style.display = 'none'
  }
  if (document.documentElement) mount()
  else addEventListener('DOMContentLoaded', mount)
  document.addEventListener('readystatechange', mount)
})()
`

export type Scene = {
  page: Page
  profile: Profile
  context: BrowserContext
  /** Milliseconds from context creation to the first frame worth keeping. */
  startMark: number | null
  captions: { atMs: number; text: string }[]
  /** Set when a control never became available: where the clip should end. */
  endMark: number | null
  t0: number
}

export async function openScene(
  browser: Browser,
  profile: Profile,
  videoDir: string,
): Promise<Scene> {
  const t0 = Date.now()
  const context = await browser.newContext({
    viewport: profile.viewport,
    deviceScaleFactor: profile.scale,
    isMobile: profile.touch,
    hasTouch: profile.touch,
    colorScheme: 'dark',
    recordVideo: {
      dir: videoDir,
      size: {
        width: profile.viewport.width * profile.scale,
        height: profile.viewport.height * profile.scale,
      },
    },
  })
  await context.addInitScript(
    ({ touch, hide }) => {
      ;(window as unknown as Record<string, unknown>)['__reelTouch'] = touch
      localStorage.setItem('forge:gre:priority-flag:hideCardArt', hide ? 'true' : 'false')
    },
    { touch: profile.touch, hide: hideArt },
  )
  await context.addInitScript(OVERLAY)
  const page = await context.newPage()
  return { page, profile, context, startMark: null, captions: [], endMark: null, t0 }
}

/** Marks the first frame worth keeping: the board is up, art has loaded, the caption appears. */
export async function begin(scene: Scene, caption: string): Promise<void> {
  const { page } = scene
  if (!hideArt) {
    // Card art arrives from the image host; wait for what is on screen.
    await page
      .waitForFunction(() => [...document.images].every((img) => img.complete), undefined, {
        timeout: 20_000,
      })
      .catch(() => undefined)
  }
  await page.waitForTimeout(600)
  scene.startMark = Date.now() - scene.t0
  await setCaption(scene, caption)
}

export async function setCaption(scene: Scene, text: string): Promise<void> {
  scene.captions.push({ atMs: Date.now() - scene.t0, text })
  await scene.page.evaluate((value) => {
    const w = window as unknown as { __reelCaption?: (text: string) => void }
    w.__reelCaption?.(value)
  }, text)
}

export async function beat(scene: Scene, ms: number): Promise<void> {
  await scene.page.waitForTimeout(ms)
}

/**
 * Aims at a control the way a player would, then activates it: the pointer travels to the
 * control and rests on it, or on the phone a finger taps it.
 */
export async function press(
  scene: Scene,
  target: Locator,
  options: { read?: number; what?: string } = {},
): Promise<void> {
  const { page, profile } = scene
  try {
    await target.first().waitFor({ state: 'visible', timeout: 10_000 })
    await expect(target.first()).toBeEnabled({ timeout: 6_000 })
    await target.first().scrollIntoViewIfNeeded({ timeout: 6_000 })
  } catch (error) {
    // The clip ends on a caption saying what could not be done.
    await setCaption(scene, `Blocked: ${options.what ?? 'the next control'} is not available`)
    await beat(scene, 3000)
    scene.endMark = Date.now() - scene.t0
    throw error
  }
  await beat(scene, options.read ?? PACE.read)
  const box = await target.first().boundingBox()
  if (!box) {
    throw new Error('Control has no box to aim at')
  }
  const x = box.x + box.width / 2
  const y = box.y + box.height / 2
  if (profile.touch) {
    await page.touchscreen.tap(x, y)
  } else {
    await page.mouse.move(x, y, { steps: 30 })
    await beat(scene, PACE.aim)
    await page.mouse.down()
    await page.mouse.up()
  }
  await beat(scene, PACE.settle)
}

/** Moves the pointer onto a control and rests there without activating it (desktop only). */
export async function hover(scene: Scene, target: Locator, ms = PACE.read): Promise<void> {
  if (scene.profile.touch) {
    return
  }
  await target.first().waitFor({ state: 'visible', timeout: 30_000 })
  const box = await target.first().boundingBox()
  if (box) {
    await scene.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 30 })
  }
  await beat(scene, ms)
}

/** Closes the scene and returns where its video landed. */
export async function finish(scene: Scene, endBeat = PACE.settle): Promise<string> {
  await beat(scene, endBeat)
  const video = scene.page.video()
  await scene.context.close()
  return (await video?.path()) ?? ''
}

/** The signed-in dev session, as the e2e suites make it. */
export async function signIn(page: Page, name = 'reel'): Promise<void> {
  const email = `${name}-${Date.now()}-${Math.random().toString(16).slice(2)}@example.test`
  await page.request.post('/api/auth/request-code', { data: { email } })
  const verify = await page.request.post('/api/auth/verify', { data: { email, code: '123456' } })
  expect(verify.ok()).toBe(true)
}

async function engineReady(page: Page): Promise<void> {
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const state = window.__greState?.()
          return Boolean(state?.connected && state.horizon)
        }),
      { timeout: 240_000, intervals: [500] },
    )
    .toBe(true)
}

/** Starts a puzzle on the real board and waits until the engine has a decision to show. */
export async function startPuzzle(page: Page, id: string, seed = 42): Promise<void> {
  await signIn(page)
  await page.goto('/play/game?traffic=smoke')
  const text = puzzleText(id)
  await page.evaluate(
    async ({ id, text, seed }) => {
      const modulePath = '/src/engine/runtime/gre-session.ts'
      const { greSession } = await import(modulePath)
      greSession.startBrowser({
        execution: 'browser',
        gameType: 'puzzle',
        returnPath: '/play/game',
        challengeId: id,
        puzzleText: text,
        seed,
      })
    },
    { id, text, seed },
  )
  await page.waitForURL(/\/match\/puzzle/, { timeout: 30_000 })
  await engineReady(page)
}

/** Starts an ordinary two-deck match (opening hand and mulligan). */
export async function startMatch(
  page: Page,
  decks: { seat1Deck: string; seat2Deck: string },
  seed = 42,
): Promise<void> {
  await signIn(page)
  await page.goto('/play/game?traffic=smoke')
  await page.evaluate(
    async ({ decks, seed }) => {
      const modulePath = '/src/engine/runtime/gre-session.ts'
      const { greSession } = await import(modulePath)
      greSession.startBrowser({ gameType: 'constructed', ...decks, seed })
    },
    { decks, seed },
  )
  await page.waitForURL(/\/match\//, { timeout: 30_000 })
  await engineReady(page)
}

/** Debug aid: what a player could press right now. Printed when REEL_DEBUG=1. */
export async function snapshot(scene: Scene, label: string): Promise<void> {
  if (process.env['REEL_DEBUG'] !== '1') {
    return
  }
  const info = await scene.page.evaluate(() => ({
    prompts: [...document.querySelectorAll('[data-prompt]')].map((n) =>
      n.getAttribute('data-prompt'),
    ),
    buttons: [...document.querySelectorAll('button')]
      .filter((b) => (b as HTMLElement).offsetParent !== null)
      .map(
        (b) =>
          `${b.getAttribute('aria-label') ?? b.textContent?.trim()}${(b as HTMLButtonElement).disabled ? ' (disabled)' : ''}`,
      )
      .slice(0, 40),
    hand: [...document.querySelectorAll('[data-zone="hand"][data-owner="self"] [data-card]')].map(
      (c) =>
        `${c.getAttribute('data-card')}#${c.getAttribute('data-instance-id')}[${c.getAttribute('data-action-types')}]`,
    ),
    state: (window as unknown as { __greState?: () => { horizon?: unknown } }).__greState?.()
      ?.horizon,
  }))
  console.log(`[snap ${label}]`, JSON.stringify(info))
}
