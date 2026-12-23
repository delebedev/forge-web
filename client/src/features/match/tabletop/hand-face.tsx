import { createRoot } from 'react-dom/client'
import { CSS3DObject } from 'three/addons/renderers/CSS3DRenderer.js'
import { CardPreviewFace } from '../board/CardPreview'
import type { Piece } from './meshes'

const inlineCostWidth = 90

// The DOM face follows the existing mesh; the mesh still owns picking, motion and shadow.
export function addHandFace(piece: Piece) {
  const host = document.createElement('div')
  host.className = 'printed-hand-face'
  const object = new CSS3DObject(host)
  host.style.pointerEvents = 'none'
  piece.group.add(object)
  const root = createRoot(host)
  let rendered = ''
  return {
    host,
    update({ card, base }: Piece) {
      host.style.width = base.w + 'px'
      host.style.height = base.h + 'px'
      const exposed = Math.min(1, base.exposed ?? 1)
      host.toggleAttribute('data-crowded', exposed < 1 && exposed * base.w < inlineCostWidth)
      host.style.setProperty('--hand-overlap', (1 - exposed) * 100 + '%')
      object.scale.set(1 / base.w, 1 / base.h, 1)
      const cost = card.outsideOffer?.cost || card.face.manaCost
      const name = (card.view.faceDown && card.outsideOffer?.name) || card.face.name
      const body = { ...card.face, name, manaCost: cost }
      const key = JSON.stringify([body, card.tax])
      if (key !== rendered) {
        rendered = key
        host.dataset['handFace'] = name
        root.render(
          <>
            <CardPreviewFace body={body} />
            {card.tax > 0 && <span className="hand-tax">+{card.tax}</span>}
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
