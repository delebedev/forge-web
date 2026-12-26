import {
  CanvasTexture,
  type Vector3,
  ExtrudeGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  type Scene,
  Shape,
  SRGBColorSpace,
} from 'three'
import type { CardEffects } from './effects/card-effects'
import { protectiveKeyword } from './effects/finishes'
import { placeCopy } from './effects/groups'
import { markOf, paint, type cardStyle } from './paint'
import type { Card } from './cards'

import type { Gesture } from './gestures'
import type { Base, Pose } from './layout'
import type { Motion } from './animation'
import type { addHandFace } from './hand-face'
// A crowded desktop row leaves about 60px on a tapped creature.
const minCaptionWidth = 60

function cardEdge() {
  const shape = new Shape()
  const r = 0.05
  shape.moveTo(-0.5 + r, -0.5)
  shape.lineTo(0.5 - r, -0.5)
  shape.quadraticCurveTo(0.5, -0.5, 0.5, -0.5 + r)
  shape.lineTo(0.5, 0.5 - r)
  shape.quadraticCurveTo(0.5, 0.5, 0.5 - r, 0.5)
  shape.lineTo(-0.5 + r, 0.5)
  shape.quadraticCurveTo(-0.5, 0.5, -0.5, 0.5 - r)
  shape.lineTo(-0.5, -0.5 + r)
  shape.quadraticCurveTo(-0.5, -0.5, -0.5 + r, -0.5)
  return new ExtrudeGeometry(shape, { depth: 1, bevelEnabled: false, curveSegments: 4 }).translate(
    0,
    0,
    -1.25,
  )
}

function contactMap() {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 192
  const ctx = canvas.getContext('2d')!
  for (let i = 0; i < 30; i++) {
    ctx.fillStyle = 'rgba(0,0,0,.05)'
    ctx.beginPath()
    ctx.roundRect(13 + i, 13 + i, 166 - i * 2, 166 - i * 2, 25 - i * 0.55)
    ctx.fill()
  }
  return new CanvasTexture(canvas)
}

export type Model = {
  effects?: CardEffects
  handFace?: ReturnType<typeof addHandFace>
  group: Group
  face: Mesh<PlaneGeometry, MeshBasicMaterial>
  shadow: Mesh<PlaneGeometry, MeshBasicMaterial>
}
export type Placed = Model & { base: Base; unit: number }
export type Piece = Placed & {
  el: HTMLElement
  card: Card
  kind: string
  current?: Pose
  motion?: Motion | null
  key?: string
  selected?: boolean
  lastFrame?: number
  returning?: boolean
  holdUntil?: number
  copies?: Mesh[]
  combatPosition?: Pose
}

/** The light around a permanent. A combat pair under the pointer outranks an offer. */
export function offerLight(
  linked: boolean,
  mark: ReturnType<typeof markOf>,
  possible: boolean,
  targeting: boolean,
) {
  if (linked) {
    return 'combat'
  }
  if (mark === 'selected' || mark === 'chosen') {
    return 'selection'
  }
  const offered = mark === 'possible' || (mark === 'hover' && possible)
  return offered ? (targeting ? 'target' : 'action') : undefined
}

export function meshes(
  scene: Scene,
  nodes: Map<string, Piece>,
  images: Map<string, HTMLImageElement | null | undefined>,
  dpr: number,
) {
  const quad = new PlaneGeometry()
  const edge = cardEdge()
  const stock = new MeshBasicMaterial({ color: 0x564f42 })
  const shade = contactMap()
  function makeNode() {
    const group = new Group()
    const face = new Mesh(quad, new MeshBasicMaterial({ alphaTest: 0.5 }))
    const shadow = new Mesh(
      quad,
      new MeshBasicMaterial({ map: shade, transparent: true, depthWrite: false }),
    )
    group.add(new Mesh(edge, stock), face)
    scene.add(group, shadow)
    return { group, face, shadow }
  }

  function surface(
    node: Piece,
    drag: Gesture | null,
    palette: ReturnType<typeof cardStyle>,
    paintKey: number,
    hovered?: Card,
    targeting = false,
  ) {
    const { card, el, kind, base, face } = node
    const art = images.get(card.art)
    const payment = (drag?.hand ? nodes.get('hand/' + drag.id)?.card : hovered)?.payment
    const paying = payment?.length
      ? el.dataset['count'] && card.pileIds
        ? card.pileIds.filter((id) => payment.includes(id)).length
        : Number(payment.includes(card.id))
      : 0
    if (paying) {
      el.dataset['payCount'] = String(paying)
    } else if (el.dataset['payCount']) {
      delete el.dataset['payCount']
    }
    const source =
      !drag &&
      (kind === 'hand' || !payment?.length) &&
      hovered &&
      (hovered.id === card.id || card.pileIds?.includes(hovered.id))
    el.toggleAttribute('data-inspected-source', !!source)
    const mark = markOf(el, kind, !!paying, drag?.el === el, !!source || drag?.hover === el)
    if (node.handFace) {
      node.handFace.host.toggleAttribute('data-offered', el.classList.contains('possible'))
      node.handFace.host.dataset['mark'] = mark
      return
    }
    if (node.effects) {
      node.effects.offer = offerLight(
        el.hasAttribute('data-linked'),
        mark,
        el.classList.contains('possible'),
        targeting,
      )
    }
    // Keep a full mip level for the small lettering on a 1× screen.
    const scale = Math.max(2, dpr * 1.15)
    const w = Math.round(base.w * scale),
      h = Math.round(base.h * scale)
    const battlefieldCaption =
      ((kind === 'attacker' || kind === 'blocker') && base.w >= minCaptionWidth) ||
      (kind === 'attachment' && el.hasAttribute('data-spread'))
    const aiming = targeting && card.keywords.some(protectiveKeyword)
    const key = [
      aiming,
      card.view.objectType,
      card.view.copy,
      battlefieldCaption,
      w,
      h,
      mark,
      paying,
      base.exposed,
      card.name,
      card.face.manaCost,
      card.outsideOffer?.cost,
      card.outsideOffer?.name,
      card.art,
      art?.naturalWidth,
      card.power,
      card.toughness,
      card.damage,
      card.view.modifiedStats,
      node.effects?.counterKey,
      card.tapped,
      card.view.tapForMana,
      el.dataset['requirement'],
      el.dataset['requirementLabel'],
      card.value,
      kind,
      card.modifiers?.some((m) => m.warning),
      card.attachedTo,
      card.identity,
      card.doors.map((d) => Number(d.unlocked)).join(''),
      card.tax,
      card.face.layout,
      card.phasedOut,
      card.view.ringBearer,
      el.dataset['count'],
      card.type,
      card.keywords.join(),
      card.granted?.join(),
      card.view.combatRestrictions?.join(),
      paintKey,
    ].join('/')
    if (node.key === key) {
      return
    }
    // The rim of each lower card shares the face texture, without another
    // pick target or another texture allocation.
    if (kind === 'land' || kind === 'attacker' || kind === 'blocker') {
      const layers = Math.min(2, Number(el.dataset['count'] ?? 1) - 1)
      for (const child of node.copies ?? []) {
        node.group.remove(child)
      }
      node.copies = []
      for (let i = 1; i <= layers; i++) {
        const lower = new Mesh(quad, face.material)
        placeCopy(lower, kind === 'land', i, 0)
        node.group.add(lower)
        node.copies.push(lower)
      }
    }
    const map = new CanvasTexture(
      paint(
        card,
        kind,
        w,
        h,
        art,
        mark,
        palette,
        Number(el.dataset['count'] ?? 1),
        paying,
        battlefieldCaption,
        el.dataset['requirement'] && {
          label: el.dataset['requirementLabel'] ?? '',
          met: el.dataset['requirement'] === 'met',
        },
        aiming,
      ),
    )
    map.colorSpace = SRGBColorSpace
    face.material.map?.dispose()
    face.material.map = map
    node.key = key
  }

  function release(node: Model) {
    node.effects?.dispose()
    node.handFace?.dispose()
    scene.remove(node.group, node.shadow)
    node.face.material.map?.dispose()
    node.face.material.dispose()
    node.shadow.material.dispose()
  }

  function dispose() {
    for (const resource of [edge, stock, shade, quad]) {
      resource.dispose()
    }
  }
  return { makeNode, surface, release, dispose }
}

export function loadArt(
  url: string,
  images: Map<string, HTMLImageElement | null | undefined>,
  request: () => void,
) {
  if (!url || images.has(url)) {
    return
  }
  const img = new Image()
  img.crossOrigin = 'anonymous'
  // Some browsers expose dimensions before there are pixels to upload.
  // undefined is pending, null is a failed decode. Cache only a usable image.
  images.set(url, undefined)
  img.src = url
  void img
    .decode()
    .then(
      () => images.set(url, img),
      () => images.set(url, null),
    )
    .then(request)
}

export function positionModel({ base, group, shadow, unit }: Placed, p: Pose, point: Vector3) {
  const scale = unit * (p.fit ?? 1)
  group.position.copy(point)
  group.scale.set(base.w * scale, base.h * scale, 1.15)
  group.rotation.set(p.pitch || 0, p.roll || 0, p.yaw)
  const spread = 1.4 + p.z * 0.003
  shadow.scale.set(base.w * scale * spread, base.h * scale * spread, 1)
  shadow.position.set(point.x + p.z * 0.06, point.y - 3 - p.z * 0.14, 0)
  shadow.rotation.z = p.yaw
  shadow.material.opacity = 0.52 - p.z * 0.0027
}
