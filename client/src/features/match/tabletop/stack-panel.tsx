import { createRoot, type Root } from 'react-dom/client'
import { ComposedCardBody } from '@shared/cards/ComposedCardBody'
import { picture, escape, rulesMarkup } from './dom'
import type { Scene } from './projection'

type Entries = Scene['stack']

function StackFace({ entry }: { entry: Entries[number] }) {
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
  const roots: Root[] = []
  function releaseFaces() {
    for (const root of roots.splice(0)) {
      queueMicrotask(() => root.unmount())
    }
    for (const face of stackPanel.querySelectorAll('.stack-face')) {
      face.remove()
    }
  }
  function showFaces() {
    releaseFaces()
    if (!wide.matches || !stackPanel.hasAttribute('data-cards')) {
      return
    }
    for (const [i, entry] of current.entries()) {
      const face = document.createElement('span')
      face.className = 'stack-face'
      face.setAttribute('aria-hidden', 'true')
      stackPanel.children[i]!.append(face)
      const root = createRoot(face)
      roots.push(root)
      root.render(<StackFace entry={entry} />)
    }
  }
  wide.addEventListener('change', showFaces, { signal })
  signal.addEventListener('abort', releaseFaces, { once: true })
  return function renderStack(entries: Entries) {
    current = entries
    stackPanel.toggleAttribute('data-cards', canFan(entries))
    stackPanel.dataset['count'] = String(entries.length)
    stackPanel.hidden = !entries.length
    stackPanel.dataset['past'] = 'false'
    stackPanel.replaceChildren()
    for (const [i, entry] of entries.entries()) {
      const el = document.createElement('button')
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
      el.innerHTML =
        ((entry.hasFace && picture(source)) || '') + (tag ? '<b>' + escape(tag) + '</b>' : '')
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
      const order = i ? '#' + (i + 1) : entries.length > 1 ? 'Next of ' + entries.length : 'Next'
      position.textContent = [order, entry.seat ?? owner, kind].filter(Boolean).join(' · ')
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
      stackPanel.append(el)
    }
    showFaces()
  }
}

function canFan(entries: Entries) {
  return (
    entries.length > 0 &&
    entries.length <= 3 &&
    entries.every((e) => e.hasFace && e.source.face.layout !== 'face-down')
  )
}
