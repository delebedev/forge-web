import { useRef, useState, type ReactElement, type ReactNode } from 'react'
import { Popover } from '@base-ui/react/popover'
import styles from './Menu.module.css'

/** A button that opens a short list of links and actions; following one closes it. */
export function Menu({
  label,
  trigger,
  children,
}: {
  label: string
  /** The button to open it with, in place of the label with an arrow. */
  trigger?: ReactElement
  children: ReactNode
}) {
  const [open, setOpen] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      {trigger ? (
        <Popover.Trigger ref={button} render={trigger} aria-label={label} />
      ) : (
        <Popover.Trigger ref={button} className={styles.trigger}>
          {label}
        </Popover.Trigger>
      )}
      <Popover.Portal>
        <Popover.Positioner className={styles.positioner} align="end" sideOffset={10}>
          <Popover.Popup
            className={`public-theme ${styles.menu}`}
            aria-label={label}
            onClick={(event) => {
              if ((event.target as Element).closest('a, button')) {
                // The item goes away with the menu; a dialog it opened returns focus here.
                button.current?.focus()
                setOpen(false)
              }
            }}
          >
            {children}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}
