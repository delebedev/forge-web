import { createRoot, type Root } from 'react-dom/client'
import { ComposedCardBody } from '@shared/cards/ComposedCardBody'
import { picture, escape, rulesMarkup } from './dom'
import type { Scene } from './projection'

type Entries = Scene['stack']

export function StackFace({ entry }: { entry: Entries[number] }) {
  const { source, ability, effect, damage, cause, target } = entry
  return (
    <ComposedCardBody
      card={source.face}
      stack={{
        ability,
        effect: effect || (ability ? 'Ability' : source.face.typeLine),
        details: (
          <>
            {damage && <span>{damage}</span>}
            {cause && <span className="face-cause">{cause}</span>}
            {target && <span className="face-target">{target}</span>}
          </>
        ),
      }}
    />
  )
}

// Buttons are synchronous anchors for targeting, animation and keyboard navigation.
// Changing presentation never replaces a button or submits a choice.
export function mountStackPanel(
  stackPanel: HTMLElement,
  wide: MediaQueryList,
  signal: AbortSignal,
) {
  let current: Entries = []
  const roots = new Map<HTMLElement, Root>()
  function showFaces() {
    const visible = !signal.aborted && wide.matches && stackPanel.hasAttribute('data-cards')
    for (const [face, root] of roots) {
      if (!visible || !stackPanel.contains(face)) {
        roots.delete(face)
        face.remove()
        queueMicrotask(() => root.unmount())
      }
    }
    if (!visible) {
      return
    }
    for (const [i, entry] of current.entries()) {
      const button = stackPanel.children[i]!
      let face = button.querySelector<HTMLElement>('.stack-face')
      if (!face) {
        face = document.createElement('span')
        face.className = 'stack-face'
        face.setAttribute('aria-hidden', 'true')
        button.append(face)
        roots.set(face, createRoot(face))
      }
      roots.get(face)!.render(<StackFace entry={entry} />)
    }
  }
  wide.addEventListener('change', showFaces, { signal })
  signal.addEventListener('abort', showFaces, { once: true })
  return function renderStack(entries: Entries) {
    current = entries
    stackPanel.toggleAttribute('data-cards', canFan(entries))
    stackPanel.dataset['count'] = String(entries.length)
    stackPanel.hidden = !entries.length
    stackPanel.dataset['past'] = 'false'
    // A target or mode can arrive after the spell. Keep the same button
    // and decoded face through that update, including keyboard focus.
    for (const old of Array.from(stackPanel.children)) {
      if (!entries.some((e) => String(e.id) === old.getAttribute('data-stack-id'))) {
        old.remove()
      }
    }
    for (const [i, entry] of entries.entries()) {
      const el =
        stackPanel.querySelector<HTMLButtonElement>(`button[data-stack-id="${entry.id}"]`) ??
        document.createElement('button')
      for (const child of Array.from(el.children)) {
        if (!child.classList.contains('stack-face')) {
          child.remove()
        }
      }
      el.disabled = false
      delete el.dataset['missingArt']
      delete el.dataset['sourceId']
      const { mine, ability, label, source, owner } = entry
      el.dataset['card'] = source.name
      el.dataset['instanceId'] = String(entry.id)
      if (source.id !== entry.id) {
        el.dataset['sourceId'] = String(source.id)
      }
      el.setAttribute('aria-label', entry.caption)
      el.dataset['ability'] = String(ability)
      el.dataset['owner'] = mine ? 'own' : 'enemy'
      el.style.zIndex = String(entries.length - i)
      // A short keyword fits on its source. Longer instructions belong
      // to the current decision or to inspection, never over the art.
      const tag = entry.copy
        ? 'Copy'
        : entry.emblem
          ? 'Emblem'
          : ability
            ? label.length <= 11
              ? label
              : 'Ability'
            : ''
      el.insertAdjacentHTML(
        'afterbegin',
        ((entry.hasFace && picture(source)) || '') + (tag ? '<b>' + escape(tag) + '</b>' : ''),
      )
      const art = el.querySelector('img')
      if (art) {
        art.onerror = () => {
          el.dataset['missingArt'] = 'true'
        }
      } else {
        el.dataset['missingArt'] = 'true'
      }
      const info = document.createElement('span')
      info.className = 'stack-info'
      const position = document.createElement('small')
      const kind = entry.copy ? 'Copy' : entry.emblem ? 'Emblem' : ability ? 'Ability' : ''
      const order = document.createElement('span')
      order.className = 'stack-position'
      order.textContent = i
        ? String(i + 1)
        : entries.length > 1
          ? 'Next of ' + entries.length
          : 'Next'
      position.append(order, [entry.seat ?? owner, kind].filter(Boolean).join(' · '))
      const name = document.createElement('span')
      name.className = 'stack-name'
      name.textContent = source.name
      info.append(position, name)
      el.append(info)
      for (const [kind, text] of [
        ['effect', entry.effect],
        ['damage', entry.damage],
        ['cause', entry.cause],
        ['target', entry.target],
      ] as const) {
        if (text) {
          const line = document.createElement('span')
          line.className = 'stack-' + kind
          line.innerHTML = rulesMarkup(text)
          el.append(line)
        }
      }
      el.dataset['stackId'] = String(entry.id)
      if (!i) {
        const caption = document.createElement('span')
        caption.className = 'stack-order'
        caption.textContent = [
          entry.seat ?? owner,
          entry.copy ? 'Copy' : entry.emblem ? 'Emblem' : '',
          'Resolves next',
        ]
          .filter(Boolean)
          .join(' · ')
        el.append(caption)
      }
      if (stackPanel.children[i] !== el) {
        stackPanel.insertBefore(el, stackPanel.children.item(i))
      }
    }
    showFaces()
  }
}

function canFan(entries: Entries) {
  return (
    entries.length > 0 &&
    entries.length <= 7 &&
    entries.every((e) => e.hasFace && e.source.face.layout !== 'face-down')
  )
}
