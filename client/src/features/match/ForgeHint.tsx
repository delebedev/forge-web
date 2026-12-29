import { createPortal } from 'react-dom'
import { useId, useLayoutEffect, useRef, useState } from 'react'
import { artCropUrl } from '@shared/cards/scryfall'
import { useBoardView } from './board/BoardSettings'
import {
  useForgeHint,
  type HintContext,
  type GuidePoint,
  type GuideStep,
} from '@engine/runtime/use-forge-hint'
import styles from './GameReview.module.css'

export function ForkIcon() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M7 19V5m-4 4 4-4 4 4M7 17c0-5 11-4 11-12m-4 3 4-4 3 4" />
    </svg>
  )
}

function locate(svg: SVGSVGElement, point: GuidePoint) {
  const selector = point.stack
    ? '[data-stack-id="' + point.id + '"]'
    : point.player
      ? 'button[data-player-seat="' + point.id + '"]'
      : '[data-piece][data-id="' + point.id + '"],[data-choice][data-id="' + point.id + '"]'
  return svg.closest('[data-board]')?.querySelector<HTMLElement>(selector)
}

function Guide({ step }: { step: GuideStep }) {
  const tip = useId()
  const overlay = useRef<SVGSVGElement>(null)
  useLayoutEffect(() => {
    const svg = overlay.current!
    let frame = 0
    const end = performance.now() + 900
    function draw() {
      const source = step.from && locate(svg, step.from)
      const destination = step.to && locate(svg, step.to)
      const a = source?.getBoundingClientRect()
      const b = destination?.getBoundingClientRect()
      for (const [i, r] of [a, b].entries()) {
        const rect = svg.querySelectorAll('rect')[i]!
        rect.style.display = r?.width ? '' : 'none'
        if (!r?.width) {
          continue
        }
        const tapped = (i ? destination : source)?.dataset['tapped'] === 'true'
        rect.setAttribute(
          'transform',
          tapped ? 'rotate(19 ' + (r.left + r.width / 2) + ' ' + (r.top + r.height / 2) + ')' : '',
        )
        rect.setAttribute('x', String(r.left - 4))
        rect.setAttribute('y', String(r.top - 4))
        rect.setAttribute('width', String(r.width + 8))
        rect.setAttribute('height', String(r.height + 8))
      }
      const path = svg.querySelector('path[data-line]')!
      if (a?.width && b?.width) {
        const stack = step.from?.stack
        const x = stack ? a.left - 6 : a.left + a.width / 2
        const y = stack ? a.top + a.height / 2 : a.top - 6
        const endX = stack ? b.right + 12 : b.left + b.width / 2
        const endY = stack ? b.top + b.height / 2 : b.bottom + 13
        const bend = stack
          ? 'C' + (x - 60) + ' ' + y + ' ' + (endX + 60) + ' ' + endY
          : 'C' + x + ' ' + (y - 55) + ' ' + endX + ' ' + (endY + 55)
        const start = 'M' + x + ' ' + y
        path.setAttribute(
          'd',
          step.to?.player && !stack ? start + 'v-38' : start + ' ' + bend + ' ' + endX + ' ' + endY,
        )
      } else {
        path.removeAttribute('d')
      }
      if (performance.now() < end) {
        cancelAnimationFrame(frame)
        frame = requestAnimationFrame(draw)
      }
    }
    draw()
    window.addEventListener('resize', draw)
    window.addEventListener('scroll', draw, true)
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('resize', draw)
      window.removeEventListener('scroll', draw, true)
    }
  }, [step.from, step.to])
  return (
    <svg
      className={styles.guide}
      ref={overlay}
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
    >
      <defs>
        <marker id={tip} markerWidth="8" markerHeight="8" refX="5" refY="4" orient="auto">
          <path d="M1 1L6 4L1 7" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.6" />
        </marker>
      </defs>
      <rect rx="10" />
      <rect rx="10" />
      <path
        data-line=""
        markerEnd={'url(#' + tip + ')'}
        strokeDasharray="5 7"
        strokeLinecap="round"
      />
    </svg>
  )
}

export function ForgeHint(props: HintContext) {
  const { hideCardArt } = useBoardView()
  const { eligible, open, toggle, hint } = useForgeHint(props)
  const pick = typeof hint === 'object' ? hint : undefined
  const id = pick?.highlight
  const modes = pick?.modes
  const anchor = useRef<HTMLSpanElement>(null)
  const [dialog, setDialog] = useState<Element | null>(null)
  useLayoutEffect(() => {
    const boardRoot = anchor.current?.closest('[data-board]')
    const answers = boardRoot?.querySelector('#answers')
    const update = () =>
      setDialog(eligible ? (answers?.querySelector('dialog.casting .cast-copy') ?? null) : null)
    update()
    if (!answers || !eligible) {
      return
    }
    const observer = new MutationObserver(update)
    observer.observe(answers, { subtree: true, childList: true })
    return () => observer.disconnect()
  }, [eligible])
  useLayoutEffect(() => {
    const root = anchor.current?.closest('[data-board]')
    if (!root || !open) {
      return
    }
    const selectors =
      modes?.groups.map((g) => '[data-cto-id="' + modes.cto + '"][data-grp-id="' + g + '"]') ?? []
    if (id) {
      selectors.push('.printed-hand-face[data-instance-id="' + id + '"]')
    }
    if (!selectors.length) {
      return
    }
    const highlighted = new Set<Element>()
    function mark() {
      for (const element of root!.querySelectorAll(selectors.join(','))) {
        element.setAttribute('data-forge-pick', '')
        highlighted.add(element)
      }
    }
    mark()
    const observer = new MutationObserver(mark)
    observer.observe(root, { subtree: true, childList: true })
    return () => {
      observer.disconnect()
      for (const element of highlighted) {
        element.removeAttribute('data-forge-pick')
      }
    }
  }, [id, modes, open])
  const controls = eligible && (
    <>
      <button type="button" className={styles.ask} aria-expanded={open} onClick={toggle}>
        <ForkIcon />
        {open ? 'Hide hint' : 'Ask Forge'}
      </button>
      {hint && (
        <div className={styles.hint} role="status">
          {typeof hint === 'string' ? (
            hint
          ) : (
            <>
              <div className={styles.pick}>
                {!hideCardArt && hint.artwork && (
                  <img alt="" src={artCropUrl(hint.artwork.imageUrl)} />
                )}
                <div>
                  <small>{hint.label}</small>
                  <b>{hint.title}</b>
                </div>
              </div>
              {hint.arrows.map((p) => (
                <Guide key={p.from?.id ?? p.to?.id} step={p} />
              ))}
              {hint.differs && <div>Your choices differ.</div>}
              <div className={styles.planRows}>
                {hint.details.map((detail, i) => (
                  <div key={i} className={styles.stepDetail}>
                    {detail}
                  </div>
                ))}
              </div>
              {!!hint.matched && <div className={styles.stepDetail}>{hint.matched} selected</div>}
              {hint.original && <div className={styles.original}>{hint.original}</div>}
            </>
          )}
        </div>
      )}
    </>
  )
  return (
    <>
      <span hidden ref={anchor} />
      {dialog
        ? createPortal(<div className={styles.dialogHint}>{controls}</div>, dialog)
        : controls}
    </>
  )
}
