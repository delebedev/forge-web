import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'

// Mounted with the live interaction key. Looking away never clears its draft.
export function Decision({
  heading,
  family,
  label,
  source,
  kind,
  compare = true,
  payment = false,
  hint,
  notice,
  disabled,
  cancel,
  children,
  actions,
}: {
  heading: string
  family?: string
  label?: string
  source?: string
  kind?: string
  compare?: boolean
  payment?: boolean
  hint?: ReactNode
  notice?: string
  disabled: boolean
  cancel?: () => void
  children: ReactNode
  actions?: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const [aside, setAside] = useState(false)
  const pressed = useRef<Element | null>(null)
  useLayoutEffect(() => {
    const dialog = ref.current!
    if (!aside) {
      dialog.showModal()
      dialog.querySelector('h2')?.focus({ preventScroll: true })
    }
    return () => dialog.close()
  }, [aside])
  const viewBoard = (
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
        data-compare={compare || undefined}
        data-payment={payment || undefined}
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
        onCancel={(e) => {
          e.preventDefault()
          if (!disabled) {
            cancel?.()
          }
        }}
      >
        <div className="cast-layout">
          <div className="cast-copy">
            <h2 tabIndex={-1}>{heading}</h2>
            {hint && <p>{hint}</p>}
            {notice && <p role="status">{notice}</p>}
          </div>
          <fieldset className="decision-body" disabled={disabled}>
            {children}
          </fieldset>
          <fieldset className="cast-tools" disabled={disabled}>
            {cancel && <button onClick={cancel}>Cancel</button>}
            {actions}
            {!compare && viewBoard}
          </fieldset>
          {compare && viewBoard}
        </div>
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
