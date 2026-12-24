import { manaText } from '@shared/cards/mana'
export const WIDE_TABLE_QUERY = '(min-width: 920px) and (min-height: 590px)'

type ElementFor<K> = K extends 'inspect' | 'zones'
  ? HTMLDialogElement
  : K extends 'player' | 'opponent' | 'confirm' | 'decline' | 'mulligan' | 'end-turn'
    ? HTMLButtonElement
    : HTMLElement

// Capture the stable controls from this mount before cards, dialogs or
// another board can add identically named descendants.
export function surfaceElements(surface: HTMLElement) {
  const elements = new Map(
    Array.from(surface.querySelectorAll<HTMLElement>('[id]'), (el) => [el.id, el]),
  )
  return function byId<K extends string>(id: K): ElementFor<K> {
    const el = elements.get(id) ?? surface.querySelector<HTMLElement>('#' + CSS.escape(id))
    if (!el) {
      throw Error('Missing table control ' + id)
    }
    return el as ElementFor<K>
  }
}
export type ById = ReturnType<typeof surfaceElements>
export const icon = (name: string) => '<svg aria-hidden="true"><use href="#i-' + name + '"/></svg>'
export const escape = (value: unknown) =>
  String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
export function picture(card: { art: string }) {
  return card.art
    ? '<span class="window"><img class="crop" draggable="false" alt="" src="' +
        escape(card.art) +
        '"></span>'
    : ''
}

/** The accessible stack label keeps the original rules text. */
export function rulesMarkup(text: string) {
  return manaText(text)
    .map((part) => {
      if (typeof part === 'string') {
        return escape(part)
      }
      const icons = part.map((pip) =>
        typeof pip === 'string' ? escape(pip) : '<i class="' + escape(pip.classes) + '"></i>',
      )
      return '<span class="cost">' + icons.join('') + '</span>'
    })
    .join('')
}
