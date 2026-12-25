import sheetUrl from './gingerbrute.webp'

/** Drawn size of one picture on the board, and of the figure inside it. */
export const SPRITE = 168
export const BODY = { w: 84, h: 104 }
/** From the picture's centre to the body's top left corner. */
export const BODY_OFFSET = { x: -42, y: -50 }

const FRAME = 400
const COLUMNS = 9
const FRAMES = 54
/** Crumbs and dust fly around him, so his canvas is larger than he is. */
const CANVAS = { w: 480, h: 260 }

/** First picture, number of pictures, pictures a second, and whether it repeats. */
const ACTIONS = {
  in: [0, 8, 24, true],
  skid: [8, 6, 13, false],
  wait: [14, 12, 11, true],
  give: [26, 4, 14, false],
  read: [30, 12, 12, true],
  go: [42, 4, 11, false],
  out: [46, 8, 24, true],
} as const
export type Action = keyof typeof ACTIONS

export const actionMs = (name: Action) => (ACTIONS[name][1] / ACTIONS[name][2]) * 1000

type Particle = {
  dust: boolean
  x: number
  y: number
  floor: number
  vx: number
  vy: number
  life: number
  size: number
  color: string
}

const scale = () => Math.min(window.devicePixelRatio || 1, 2)

/** Cuts the sheet into pictures of the drawn size, so drawing him never touches the large sheet. */
export async function loadPictures(): Promise<ImageBitmap[]> {
  const response = await fetch(sheetUrl)
  if (!response.ok) {
    throw new Error(`Pictures answered ${response.status}`)
  }
  // Decoded once: cutting from an image element would decode the whole sheet for every picture.
  const sheet = await createImageBitmap(await response.blob())
  const size = Math.round(SPRITE * scale())
  try {
    return await Promise.all(
      Array.from({ length: FRAMES }, (_, i) =>
        createImageBitmap(
          sheet,
          (i % COLUMNS) * FRAME,
          Math.floor(i / COLUMNS) * FRAME,
          FRAME,
          FRAME,
          { resizeWidth: size, resizeHeight: size, resizeQuality: 'high' },
        ),
      ),
    )
  } finally {
    sheet.close()
  }
}

/** Draws him on a small canvas of his own that travels with him. The board's canvas is never asked to draw. */
export function createSprite(canvas: HTMLCanvasElement, pictures: ImageBitmap[], still: boolean) {
  const dpr = scale()
  canvas.width = CANVAS.w * dpr
  canvas.height = CANVAS.h * dpr
  canvas.style.width = CANVAS.w + 'px'
  canvas.style.height = CANVAS.h + 'px'
  const context = canvas.getContext('2d')!
  let action: Action = 'wait'
  let began = 0
  let x = 0
  let y = 0
  let shown = false
  let drawn = -1
  let particles: Particle[] = []
  let last = 0
  let frame: number | undefined
  let timer: number | undefined
  let move: { ms: number; start: number; at: (t: number) => void; done: () => void } | undefined
  let disposed = false

  const spread = () => Math.random() - 0.5
  function crumbs(dx: number, dy: number, count: number, vx: number, life = 1.1) {
    for (let i = 0; !still && i < count; i++) {
      const top = y + dy
      const tint = Math.random()
      particles.push({
        dust: false,
        x: x + dx + spread() * 16,
        y: top,
        floor: top + 8 + Math.random() * 12,
        vx: vx + spread() * 2.6,
        vy: -Math.random() * 2.8 - 0.4,
        life,
        size: 0.7 + Math.random() * 1.9,
        color: tint > 0.7 ? '#e8a352' : tint > 0.3 ? '#b4651f' : '#7a3a14',
      })
    }
    request()
  }
  function dust(dx: number, dy: number, count: number, vx: number) {
    for (let i = 0; !still && i < count; i++) {
      particles.push({
        dust: true,
        x: x + dx + spread() * 24,
        y: y + dy,
        floor: Infinity,
        vx: vx * Math.random(),
        vy: -Math.random() * 0.4,
        life: 0.6,
        size: 6 + Math.random() * 6,
        color: '',
      })
    }
    request()
  }

  function picture(now: number): number {
    const [first, count, rate, repeats] = ACTIONS[action]
    if (still) {
      return first
    }
    const i = Math.max(0, Math.floor(((now - began) / 1000) * rate))
    return first + (repeats ? i % count : Math.min(i, count - 1))
  }

  function drawDust(p: Particle) {
    const radius = p.size * (2.6 - p.life * 2)
    const fill = context.createRadialGradient(p.x, p.y, 0, p.x, p.y, radius)
    fill.addColorStop(0, '#c0ad90')
    fill.addColorStop(1, '#c0ad9000')
    context.globalAlpha = Math.max(0, p.life) * 0.32
    context.fillStyle = fill
    context.fillRect(p.x - radius, p.y - radius, 2 * radius, 2 * radius)
  }

  function render(now: number) {
    frame = undefined
    if (disposed) {
      return
    }
    const elapsed = Math.min(50, now - last) / 16.7
    last = now
    const moving = move
    if (moving) {
      const t = Math.min(1, Math.max(0, (now - moving.start) / moving.ms))
      moving.at(t)
      if (t === 1) {
        move = undefined
        moving.done()
      }
    }
    const next = picture(now)
    if (next !== drawn && shown && (action === 'in' || action === 'out') && next % 4 === 0) {
      crumbs(0, 44, 4, action === 'in' ? 1.6 : -1.6)
    }
    if (next !== drawn || particles.length || moving) {
      drawn = next
      draw(next, elapsed)
    }
    schedule(now)
  }

  function draw(index: number, elapsed: number) {
    const left = Math.round(x - CANVAS.w / 2)
    const top = Math.round(y - CANVAS.h / 2)
    canvas.style.transform = `translate(${left}px,${top}px)`
    context.setTransform(1, 0, 0, 1, 0, 0)
    context.clearRect(0, 0, canvas.width, canvas.height)
    context.setTransform(dpr, 0, 0, dpr, -left * dpr, -top * dpr)
    for (const p of particles) {
      if (p.dust) {
        drawDust(p)
      }
    }
    context.globalAlpha = 1
    const image = pictures[index]
    if (shown && image) {
      context.drawImage(image, x - SPRITE / 2, y - SPRITE / 2, SPRITE, SPRITE)
    }
    for (const p of particles) {
      p.life -= elapsed / 60
      p.x += p.vx * elapsed
      p.y += p.vy * elapsed
      if (p.dust) {
        continue
      }
      p.vy += 0.3 * elapsed
      if (p.y > p.floor) {
        p.y = p.floor
        p.vy *= -0.3
        p.vx *= 0.5
      }
      context.globalAlpha = Math.min(1, Math.max(0, p.life * 2))
      context.fillStyle = p.color
      context.fillRect(p.x, p.y, p.size, p.size)
    }
    particles = particles.filter((p) => p.life > 0)
  }

  /** Every display frame while something travels; otherwise only when the next picture is due. */
  function schedule(now: number) {
    if (move || particles.length) {
      request()
      return
    }
    const [, count, rate, repeats] = ACTIONS[action]
    const at = Math.max(0, Math.floor(((now - began) / 1000) * rate))
    if (!shown || still || (!repeats && at >= count - 1)) {
      return
    }
    window.clearTimeout(timer)
    timer = window.setTimeout(request, Math.max(0, began + ((at + 1) * 1000) / rate - now))
  }
  function request() {
    if (!disposed) {
      frame ??= requestAnimationFrame(render)
    }
  }

  return {
    get at() {
      return { x, y }
    },
    crumbs,
    dust,
    play(name: Action) {
      action = name
      began = performance.now()
      drawn = -1
      request()
    },
    show(value: boolean) {
      shown = value
      drawn = -1
      request()
    },
    put(to: { x: number; y: number }) {
      x = to.x
      y = to.y
      drawn = -1
      request()
    },
    /** Moves him over `ms`; `path` gives his place for 0 to 1. */
    travel(ms: number, path: (t: number) => { x: number; y: number }): Promise<void> {
      return new Promise((done) => {
        move = {
          ms: Math.max(1, ms),
          start: performance.now(),
          at(t) {
            const to = path(t)
            x = to.x
            y = to.y
          },
          done,
        }
        request()
      })
    },
    dispose() {
      disposed = true
      window.clearTimeout(timer)
      if (frame !== undefined) {
        cancelAnimationFrame(frame)
      }
      for (const image of pictures) {
        image.close()
      }
    },
  }
}
export type Sprite = ReturnType<typeof createSprite>
