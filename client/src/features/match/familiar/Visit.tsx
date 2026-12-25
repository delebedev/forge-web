import { useEffect, useEffectEvent, useRef, useState } from 'react'
import type { PlayerLetter } from '@contract/wire-schemas'
import { findPlace, isFree, takenOn, type Box, type Point } from './placement'
import { actionMs, BODY, BODY_OFFSET, createSprite, loadPictures, type Sprite } from './sprite'
import { cardPicture } from '@shared/cards/card-picture'
import face from './gingerbrute-face.webp'
import styles from './Visit.module.css'

const CALM_MS = 1200
const LOOK_MS = 250
const STAY_MS = 30_000
const RUN_SPEED = 300
const LEAVE_SPEED = 330
const LONGEST_RUN_MS = 2400
const SKID = 46
const EDGE = 100
const LETTER_GAP = 10

type Phase = 'away' | 'running' | 'waiting' | 'open' | 'leaving'

export type VisitProps = {
  letter: PlayerLetter
  /** A good moment to run in. */
  calm: boolean
  /** The game ended, so he leaves. */
  over: boolean
  onArrive: () => void
  /** The letter is open in front of the player. */
  onRead: () => void
  onGone: () => void
}

const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms))
const bodyAt = (p: Point): Box => ({ x: p.x + BODY_OFFSET.x, y: p.y + BODY_OFFSET.y, ...BODY })
const inside = (box: Box, area: Box) =>
  box.x >= area.x && box.y >= area.y && box.x + box.w <= area.w && box.y + box.h <= area.h

const wholeOf = (board: HTMLElement): Box => ({
  x: 0,
  y: 0,
  w: board.clientWidth,
  h: board.clientHeight,
})

/** Free table for him, nearest to the right edge where he comes in. `crowded` settles for a place among the cards. */
function standOn(board: HTMLElement, crowded = false): Point | null {
  const area = wholeOf(board)
  const { decision, table } = takenOn(board)
  const near = { x: area.w * 0.86, y: area.h * 0.52 }
  const place = crowded
    ? findPlace(BODY, area, near, decision, table)
    : findPlace(BODY, area, near, [...decision, ...table])
  return place && { x: place.x - BODY_OFFSET.x, y: place.y - BODY_OFFSET.y }
}

export default function Visit({ letter, calm, over, onArrive, onRead, onGone }: VisitProps) {
  const layer = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const card = useRef<HTMLDivElement>(null)
  const sprite = useRef<Sprite | null>(null)
  const feed = useRef<HTMLButtonElement>(null)
  const byKeyboard = useRef(false)
  const returnTo = useRef<HTMLElement | null>(null)
  const stayed = useRef(0)
  const moving = useRef(false)
  const flown = useRef(false)
  const hidden = useRef(false)
  // Each act takes over from the one before it, which stops at its next step.
  const act = useRef(0)
  const [still] = useState(() => matchMedia('(prefers-reduced-motion: reduce)').matches)
  const [ready, setReady] = useState(false)
  const [phase, setPhase] = useState<Phase>('away')
  const [spot, setSpot] = useState<Point>({ x: 0, y: 0 })
  const [letterAt, setLetterAt] = useState<Point | null>(null)
  const board = () => layer.current?.parentElement ?? null

  useEffect(() => {
    let left = false
    loadPictures().then(
      (pictures) => {
        if (left || !canvas.current) {
          pictures.forEach((p) => p.close())
          return
        }
        sprite.current = createSprite(canvas.current, pictures, still)
        setReady(true)
      },
      () => {
        if (!left) {
          onGone()
        }
      },
    )
    return () => {
      left = true
      sprite.current?.dispose()
      sprite.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function arrive(to: Point) {
    const s = sprite.current
    if (!s) {
      return
    }
    const mine = ++act.current
    onArrive()
    setPhase('running')
    setSpot(to)
    if (!still) {
      const from = (layer.current?.clientWidth ?? 0) + EDGE - to.x
      const at = (d: number) => ({ x: to.x + d, y: to.y - d * 0.3 })
      s.put(at(from))
      s.play('in')
      s.show(true)
      await s.travel(Math.min(LONGEST_RUN_MS, (from / RUN_SPEED) * 1000), (t) =>
        at((1 - t) * (from - SKID) + SKID),
      )
      if (act.current !== mine) {
        return
      }
      s.play('skid')
      s.dust(-14, 44, 9, -2)
      s.crumbs(-10, 44, 16, -2.4, 1.6)
      await s.travel(actionMs('skid'), (t) => at(SKID * (1 - Math.min(1, t * 2)) ** 2))
      if (act.current !== mine) {
        return
      }
    }
    s.put(to)
    s.show(true)
    s.play('wait')
    setPhase('waiting')
  }

  async function leave() {
    const s = sprite.current
    if (!s || phase === 'leaving') {
      return
    }
    act.current++
    setPhase('leaving')
    if (!still) {
      s.play('go')
      await wait(actionMs('go') + 60)
      s.dust(-10, 46, 8, -2)
      s.play('out')
      const from = s.at
      const distance = (layer.current?.clientWidth ?? 0) + EDGE - from.x
      await s.travel(Math.min(LONGEST_RUN_MS, (distance / LEAVE_SPEED) * 1000), (t) => ({
        x: from.x + distance * t,
        y: from.y + distance * t * 0.24,
      }))
    }
    s.show(false)
    onGone()
  }

  function hide(value: boolean) {
    if (hidden.current !== value) {
      hidden.current = value
      sprite.current?.show(!value)
    }
  }

  /**
   * Something else needs his place, so he runs to another one. Without one he runs away; while his letter is open he
   * stays among the cards, and is not drawn at all if only a decision's place is left.
   */
  async function makeWay(area: HTMLElement, onDecision: boolean) {
    const s = sprite.current
    if (!s) {
      return
    }
    const to = standOn(area) ?? (phase === 'open' && onDecision ? standOn(area, true) : null)
    if (!to) {
      if (phase === 'waiting') {
        void leave()
      } else {
        hide(onDecision)
      }
      return
    }
    hide(false)
    const mine = act.current
    moving.current = true
    setSpot(to)
    if (phase === 'waiting') {
      setPhase('running')
    }
    if (!still) {
      const from = s.at
      const run = Math.hypot(to.x - from.x, to.y - from.y)
      s.play(to.x < from.x ? 'in' : 'out')
      await s.travel((run / RUN_SPEED) * 1000, (t) => ({
        x: from.x + (to.x - from.x) * t,
        y: from.y + (to.y - from.y) * t,
      }))
    }
    if (act.current !== mine) {
      return
    }
    s.put(to)
    s.play(phase === 'open' ? 'read' : 'wait')
    moving.current = false
    setPhase(phase)
  }

  function placeLetter(area: HTMLElement) {
    if (!card.current) {
      return
    }
    const whole = wholeOf(area)
    const size = { w: card.current.offsetWidth, h: card.current.offsetHeight }
    const { decision, table } = takenOn(area)
    const lies = letterAt && { ...letterAt, ...size }
    if (lies && inside(lies, whole) && isFree(lies, decision)) {
      return
    }
    const body = bodyAt(spot)
    const near = { x: body.x + body.w / 2 - size.w / 2, y: body.y - size.h - LETTER_GAP }
    const place = findPlace(size, whole, near, decision, [...table, body])
    if (!place && !flown.current) {
      // The player has not seen it, so it stays unread and comes again in the next game.
      void leave()
      return
    }
    setLetterAt(place)
  }

  const look = useEffectEvent(() => {
    const area = board()
    if (!area || document.hidden) {
      return
    }
    const current = act.current
    if (phase === 'open') {
      placeLetter(area)
    }
    if (moving.current || act.current !== current) {
      return
    }
    const { decision, table } = takenOn(area)
    const body = bodyAt(spot)
    const onDecision = !inside(body, wholeOf(area)) || !isFree(body, decision)
    if (onDecision || !isFree(body, table)) {
      void makeWay(area, onDecision)
      return
    }
    hide(false)
    // Time behind a dialog is time the player could not see him.
    if (phase === 'waiting' && !document.querySelector('dialog:modal')) {
      stayed.current += LOOK_MS
      if (stayed.current >= STAY_MS) {
        void leave()
      }
    }
  })
  useEffect(() => {
    if (phase !== 'waiting' && phase !== 'open') {
      return
    }
    look()
    const timer = setInterval(look, LOOK_MS)
    return () => clearInterval(timer)
  }, [phase])

  const come = useEffectEvent(() => {
    const area = board()
    const to = area && !document.hidden && !document.querySelector('dialog:modal') && standOn(area)
    if (to) {
      void arrive(to)
    }
  })
  useEffect(() => {
    if (!ready || !calm || phase !== 'away') {
      return
    }
    const timer = setInterval(come, CALM_MS)
    return () => clearInterval(timer)
  }, [ready, calm, phase])

  const end = useEffectEvent(() => {
    if (phase === 'away') {
      onGone()
    } else if (phase !== 'open' || !letterAt) {
      // A letter in front of the player stays until they have read it.
      void leave()
    }
  })
  useEffect(() => {
    if (over) {
      end()
    }
  }, [over])

  async function open(withKeyboard: boolean) {
    const s = sprite.current
    if (!s || phase !== 'waiting' || moving.current) {
      return
    }
    byKeyboard.current = withKeyboard
    returnTo.current = withKeyboard ? (document.activeElement as HTMLElement | null) : null
    const mine = ++act.current
    setPhase('open')
    s.play('give')
    await wait(still ? 0 : actionMs('give'))
    if (act.current !== mine) {
      return
    }
    if (!moving.current) {
      s.play('read')
    }
  }

  // The letter grows out of his hand once its place is known.
  useEffect(() => {
    if (!letterAt || !card.current || flown.current) {
      return
    }
    flown.current = true
    onRead()
    if (byKeyboard.current) {
      feed.current?.focus({ preventScroll: true })
    }
    if (still) {
      return
    }
    const x = spot.x - letterAt.x - card.current.offsetWidth / 2
    const y = spot.y - letterAt.y - card.current.offsetHeight / 2
    card.current.animate(
      [
        { opacity: 0, transform: `translate(${x}px,${y}px) rotate(-8deg) scale(.14)` },
        {
          opacity: 1,
          transform: `translate(${x * 0.8}px,${y * 0.6 - 24}px) rotateX(40deg) rotate(6deg) scale(.36)`,
          offset: 0.3,
        },
        { opacity: 1, transform: 'none' },
      ],
      { duration: 560, easing: 'cubic-bezier(.2,.8,.25,1)' },
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [letterAt, spot, still])

  async function eat() {
    const s = sprite.current
    if (!s || phase !== 'open') {
      return
    }
    act.current++
    if (card.current?.contains(document.activeElement)) {
      const back = returnTo.current
      feed.current?.blur()
      if (back?.isConnected && !layer.current?.contains(back)) {
        back.focus({ preventScroll: true })
      }
    }
    setPhase('leaving')
    if (!still && card.current && letterAt) {
      const mouth = { x: s.at.x, y: s.at.y - 16 }
      const x = mouth.x - letterAt.x - card.current.offsetWidth / 2
      const y = mouth.y - letterAt.y - card.current.offsetHeight / 2
      card.current.animate(
        [
          { opacity: 1, transform: 'none' },
          {
            opacity: 1,
            transform: `translate(${x * 0.5}px,${y * 0.4 - 30}px) rotate(9deg) scale(.45)`,
            offset: 0.6,
          },
          { opacity: 1, transform: `translate(${x}px,${y}px) rotate(24deg) scale(.03)` },
        ],
        { duration: 460, easing: 'cubic-bezier(.5,0,.8,.4)', fill: 'forwards' },
      )
      await wait(450)
    }
    setLetterAt(null)
    for (let i = 0; !still && i < 4; i++) {
      s.crumbs(0, -16, 7, 0, 1)
      await wait(150)
    }
    await leave()
  }

  const body = bodyAt(spot)
  return (
    <div ref={layer} className={styles.layer} data-familiar={phase}>
      <canvas ref={canvas} className={styles.sprite} aria-hidden="true" />
      <span className={styles.spoken} role="status">
        {phase === 'waiting' ? 'Gingerbrute has a letter for you.' : ''}
      </span>
      {phase === 'waiting' && (
        <button
          type="button"
          className={styles.hit}
          style={{ left: body.x, top: body.y, width: body.w, height: body.h }}
          aria-label="Take the letter from Gingerbrute"
          // A mouse press leaves the focus, and so the board's shortcuts, where they were.
          onMouseDown={(event) => event.preventDefault()}
          onClick={(event) => void open(event.detail === 0)}
        />
      )}
      {(phase === 'open' || (phase === 'leaving' && letterAt)) && (
        <div
          ref={card}
          className={styles.letter}
          role="dialog"
          aria-label={letter.title}
          data-placed={letterAt !== null || undefined}
          style={letterAt ? { left: letterAt.x, top: letterAt.y } : undefined}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.stopPropagation()
              void eat()
            }
          }}
        >
          <strong className={styles.name}>{letter.title}</strong>
          <img className={styles.art} src={cardPicture(face, 440, 190)} alt="" />
          <span className={styles.type}>Letter — Your report</span>
          <div className={styles.rules}>
            <p>{letter.body}</p>
            <p className={styles.flavor}>{letter.flavor}</p>
          </div>
          <button
            ref={feed}
            type="button"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => void eat()}
          >
            Feed it to him
          </button>
        </div>
      )}
    </div>
  )
}
