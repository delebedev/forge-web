import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useFeedbackOpen } from '@shared/ui/FeedbackDialog'
import { WIDE_TABLE_QUERY } from './wide-table'
import { Cost } from './mana'

import type { Card } from './cards'
import type { Scene } from './projection'
import { StackFace } from './stack-panel'
import { ComposedCardBody } from '@shared/cards/ComposedCardBody'

export function DecisionSource({
  origin,
  entry,
  inspect,
}: {
  origin: Card
  entry?: Scene['stack'][number]
  inspect: (c: Card) => void
}) {
  return (
    !origin.view.faceDown && (
      <button
        type="button"
        className="decision-source"
        aria-label={'Inspect source ' + origin.name}
        onClick={() => inspect(origin)}
      >
        <span className="decision-face">
          {entry ? (
            <StackFace entry={entry} />
          ) : (
            <ComposedCardBody card={origin.face} showFaceRules />
          )}
        </span>
        <span>
          {entry ? entry.owner + ' · ' : ''}
          {origin.name}
        </span>
      </button>
    )
  )
}

// Mounted with the live interaction key. Looking away never clears its draft.
export function Decision({
  heading,
  family,
  label,
  source,
  reference,
  kind,
  compare = true,
  besideBoard = false,
  payment = false,
  hint,
  notice,
  disabled,
  cancel,
  cancelLabel = 'Cancel',
  children,
  actions,
}: {
  heading: string
  family?: string
  label?: string
  source?: string
  reference?: ReactNode
  kind?: string
  compare?: boolean
  besideBoard?: boolean
  payment?: boolean
  hint?: ReactNode
  notice?: string
  disabled: boolean
  cancel?: () => void
  cancelLabel?: string
  children: ReactNode
  actions?: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const [aside, setAside] = useState(false)
  const [wide, setWide] = useState(
    () => typeof matchMedia === 'function' && matchMedia(WIDE_TABLE_QUERY).matches,
  )
  const beside = besideBoard && wide
  // A decision that arrives while the player writes feedback opens once they are done.
  const waiting = useFeedbackOpen() && !beside
  useLayoutEffect(() => {
    if (!besideBoard) {
      return
    }
    const layout = matchMedia(WIDE_TABLE_QUERY)
    const update = () => setWide(layout.matches)
    update()
    layout.addEventListener('change', update)
    return () => layout.removeEventListener('change', update)
  }, [besideBoard])
  const pressed = useRef<Element | null>(null)
  useLayoutEffect(() => {
    const dialog = ref.current!
    if (!aside && !waiting) {
      if (beside) {
        dialog.show()
      } else {
        dialog.showModal()
      }
      dialog.querySelector('h2')?.focus({ preventScroll: true })
    }
    return () => dialog.close()
  }, [aside, beside, waiting])
  const viewBoard = !beside && (
    <button className="view-board" onClick={() => setAside(true)}>
      <svg aria-hidden="true">
        <use href="#i-eye" />
      </svg>
      View battlefield
    </button>
  )
  return (
    <>
      {aside && (
        <button className="cast-return" onClick={() => setAside(false)}>
          Return to {source || 'choices'}
        </button>
      )}
      <dialog
        className="casting"
        data-beside={beside || undefined}
        data-compare={compare || undefined}
        data-payment={(!beside && payment) || undefined}
        data-kind={kind}
        data-prompt={family}
        ref={ref}
        aria-label={label ?? (source ? heading + ' · ' + source : heading)}
        onPointerDownCapture={(e) => {
          pressed.current = (e.target as Element).closest('button')
        }}
        onClickCapture={(e) => {
          // The release that opens a card menu can synthesize a click on top of it.
          const button = (e.target as Element).closest('button')
          if (e.detail && pressed.current !== button) {
            e.stopPropagation()
          }
          pressed.current = null
        }}
        onKeyDown={(e) => {
          if (beside && e.key === 'Escape' && !disabled && !e.repeat) {
            e.preventDefault()
            cancel?.()
          }
        }}
        onCancel={(e) => {
          e.preventDefault()
          if (!disabled) {
            cancel?.()
          }
        }}
      >
        <div className="cast-layout">
          <div className="cast-copy">
            <h2 tabIndex={-1}>
              <Cost text={heading} />
            </h2>
            {hint && <p>{typeof hint === 'string' ? <Cost text={hint} /> : hint}</p>}
            {notice && <p role="status">{notice}</p>}
          </div>
          <fieldset className="decision-body" disabled={disabled}>
            {children}
          </fieldset>
          <fieldset className="cast-tools" disabled={disabled}>
            {cancel && <button onClick={cancel}>{cancelLabel}</button>}
            {actions}
            {!compare && viewBoard}
          </fieldset>
          {compare && viewBoard}
        </div>
        {!beside && reference}
      </dialog>
    </>
  )
}

export function Stepper({
  label,
  value,
  less,
  more,
  adjust,
}: {
  label: string
  value: number
  less: boolean
  more: boolean
  adjust: (delta: 1 | -1) => void
}) {
  return (
    <div className="stepper" role="group" aria-label={label}>
      <button aria-label={'Decrease ' + label} disabled={!less} onClick={() => adjust(-1)}>
        −
      </button>
      <strong
        aria-live="polite"
        aria-label={(label === 'amount' ? 'Amount' : label) + ' is ' + value}
      >
        {value}
      </strong>
      <button aria-label={'Increase ' + label} disabled={!more} onClick={() => adjust(1)}>
        +
      </button>
    </div>
  )
}
