import { useEffect, useState } from 'react'
import { indexDraftCard } from '@shared/cards/catalog'
import type { CatalogCard } from '@shared/cards/catalog-card-view'
import { loadCardIndex } from '@shared/cards/card-index'
import { CardHoverPreview } from '@shared/cards/CardHoverPreview'
import './CardPreviews.css'

const CARD_NAME = '.changelog-card'

/**
 * Previews for the card names in the entries, on hover, keyboard focus and tap. The entries may be
 * served HTML that React does not own, so this listens on their container. The card index loads with the first name
 * a reader points at; names it does not have then become plain text.
 */
export function CardPreviews({ entries }: { entries: HTMLElement }) {
  const [shown, setShown] = useState<{ card: CatalogCard; at: DOMRect } | null>(null)

  useEffect(() => {
    let active: HTMLElement | null = null
    // Opened by focus, a tap or a click rather than by passing over.
    let pinned = false
    let visible = false
    for (const name of entries.querySelectorAll<HTMLElement>(CARD_NAME)) {
      name.tabIndex = 0
      name.role = 'button'
    }

    const hide = () => {
      active = null
      pinned = false
      visible = false
      setShown(null)
    }
    const show = async (event: Event) => {
      const name = (event.target as Element).closest<HTMLElement>(CARD_NAME)
      if (!name) {
        return
      }
      pinned = event.type !== 'pointerover' || (pinned && name === active)
      if (name === active) {
        return
      }
      active = name
      visible = false
      setShown(null)
      const index = await loadCardIndex().catch(() => null)
      if (!index) {
        // Another try at the same name asks again.
        if (active === name) {
          active = null
        }
        return
      }
      const cardOf = (element: Element) => index.card(element.textContent)
      for (const other of entries.querySelectorAll<HTMLElement>(CARD_NAME)) {
        if (!cardOf(other)) {
          // The element stays, so a keyboard reader on it keeps their place.
          other.classList.remove('changelog-card')
          other.removeAttribute('role')
          other.removeAttribute('tabindex')
        }
      }
      const card = cardOf(name)
      if (active === name && card) {
        visible = true
        setShown({ card: indexDraftCard(card), at: name.getBoundingClientRect() })
      }
    }
    const leave = (event: Event) => {
      if (active && event.target === active) {
        hide()
      }
    }
    const pressOutside = (event: Event) => {
      if (active && !active.contains(event.target as Node)) {
        hide()
      }
    }
    const press = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (pinned && visible) {
          // A dialog around the entries stays open.
          event.preventDefault()
          event.stopImmediatePropagation()
        }
        hide()
      } else if (
        (event.key === 'Enter' || event.key === ' ') &&
        (event.target as Element).matches(CARD_NAME)
      ) {
        // Space would scroll the page.
        event.preventDefault()
        void show(event)
      }
    }
    const follow = () => {
      const at = active?.getBoundingClientRect()
      if (at && (at.bottom < 0 || at.top > window.innerHeight)) {
        hide()
      } else if (at) {
        setShown((current) => current && { ...current, at })
      }
    }

    // A touch also reports pointer enter and leave, which would close the preview as the finger lifts.
    const mouse = (handle: (event: Event) => void) => (event: PointerEvent) => {
      if (event.pointerType === 'mouse') {
        handle(event)
      }
    }
    const abort = new AbortController()
    const options = { signal: abort.signal }
    const open = (event: Event) => void show(event)
    entries.addEventListener('pointerover', mouse(open), options)
    entries.addEventListener('pointerout', mouse(leave), options)
    entries.addEventListener('focusin', open, options)
    entries.addEventListener('focusout', leave, options)
    entries.addEventListener('click', open, options)
    document.addEventListener('pointerdown', pressOutside, options)
    window.addEventListener('keydown', press, { ...options, capture: true })
    document.addEventListener('scroll', follow, { ...options, capture: true, passive: true })
    return () => abort.abort()
  }, [entries])

  return <CardHoverPreview card={shown?.card} beside={shown?.at} />
}
