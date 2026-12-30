import { createRoot } from 'react-dom/client'
import { CSS3DObject } from 'three/addons/renderers/CSS3DRenderer.js'
import { CardPreviewFace, currentFace } from '../board/CardPreview'
import type { Piece } from './meshes'
import { handFace, unpricedTax } from './cards'

import { cardFrame, type ComposedCardBodyModel } from '@shared/cards/ComposedCardBody'
import type { CardFaceView } from '@engine/state/gre-view-types'

function pair(body: ComposedCardBodyModel, layout?: string) {
  const pane = (part: CardFaceView) => ({
    ...part,
    ...cardFrame(part),
    layout: 'ordinary' as const,
    stateLabels: [],
    artwork: part.artwork ?? body.artwork,
  })
  if (
    body.layout === 'two-faced' &&
    body.reverseFace &&
    ['Transform', 'Modal'].includes(layout ?? '')
  ) {
    return {
      first: { ...body, layout: 'ordinary' as const },
      second: pane(body.reverseFace),
      label:
        layout === 'Modal'
          ? 'Other side'
          : body.keywords?.some((k) => /^Disturb/i.test(k))
            ? 'Disturb from graveyard'
            : 'Transforms into',
    }
  }
  if (layout === 'Adventure') return
  const parts = body.layout === 'split' ? body.faces : body.layout === 'room' ? body.doors : []
  if (parts.length !== 2) return
  return {
    first: pane(parts[0]),
    second: pane(parts[1]),
    label: body.layout === 'room' ? 'Other door' : 'Other half',
  }
}

const inlineCostWidth = 90

// The DOM face follows the existing mesh; the mesh still owns picking, motion and shadow.
export function addHandFace(piece: Piece) {
  const host = document.createElement('div')
  host.className = 'printed-hand-face'
  host.dataset['instanceId'] = String(piece.card.id)
  const object = new CSS3DObject(host)
  host.style.pointerEvents = 'none'
  piece.group.add(object)
  const root = createRoot(host)
  let rendered = ''
  return {
    host,
    update({ card, base }: Piece) {
      host.dataset['origin'] = card.zone
      host.style.width = base.w + 'px'
      host.style.height = base.h + 'px'
      const exposed = Math.min(1, base.exposed ?? 1)
      host.toggleAttribute('data-crowded', exposed < 1 && exposed * base.w < inlineCostWidth)
      host.style.setProperty('--hand-overlap', (1 - exposed) * 100 + '%')
      object.scale.set(1 / base.w, 1 / base.h, 1)
      const printed = handFace(card)
      const body = card.zone ? currentFace(printed) : printed
      const linked =
        window.innerWidth > 850 && !card.zone && !card.view.faceDown
          ? pair(body, card.view.faceLayout)
          : undefined
      host.toggleAttribute('data-pair-left', base.x > window.innerWidth / 2)
      const tax = unpricedTax(card)
      const key = JSON.stringify([body, tax, linked?.label, card.zone])
      if (key !== rendered) {
        rendered = key
        host.dataset['handFace'] = body.name
        root.render(
          <>
            <CardPreviewFace body={linked?.first ?? body} />
            {linked && (
              <>
                <div className="other-pane" aria-hidden="true">
                  <span>{linked.label}</span>
                  <CardPreviewFace body={linked.second} />
                </div>
              </>
            )}
            {tax > 0 && <span className="hand-tax">+{tax}</span>}
          </>,
        )
      }
    },
    dispose() {
      object.removeFromParent()
      queueMicrotask(() => root.unmount())
    },
  }
}
