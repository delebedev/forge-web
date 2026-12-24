import { useRef, useState, type ReactNode } from 'react'
import { Popover } from '@base-ui/react/popover'
import styles from './HeaderMenu.module.css'

/** A header button that opens a short list of links; following one closes it. */
export function HeaderMenu({ label, children }: { label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger ref={trigger} className={styles.trigger}>
        {label}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner className={styles.positioner} align="end" sideOffset={10}>
          <Popover.Popup
            className={`public-theme ${styles.menu}`}
            aria-label={label}
            onClick={(event) => {
              if ((event.target as Element).closest('a, button')) {
                // The item goes away with the menu; a dialog it opened returns focus here.
                trigger.current?.focus()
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
