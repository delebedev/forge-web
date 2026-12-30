import { CSS3DRenderer } from 'three/addons/renderers/CSS3DRenderer.js'
import { CardEffects } from './effects/card-effects'
import { addHandFace } from './hand-face'
import { BOARD_DEFAULTS, cssTime, drift, inHand, interpolate } from './animation'
import { arrivalStart, zoneTransfers } from './transfers'
import { loadArt, meshes, positionModel, type Piece, type Placed } from './meshes'
import { combatAnimation } from './combat'
import { layoutRow, type Settings, type Pose, type Base } from './layout'
import { PerspectiveCamera, Plane, Raycaster, Scene, Vector2, Vector3, WebGLRenderer } from 'three'
import { cardStyle } from './paint'
import type { Card } from './cards'
import type { Transfer } from './motion'
import type { Gesture } from './gestures'
type Images = Map<string, HTMLImageElement | null | undefined>
export type World = ReturnType<typeof createBoard>

/**
 * Frees the graphics memory of a board that is leaving the page. Playwright's WebKit keeps the
 * canvas of a played game alive, with its buffers: about 220 MB on a desktop screen. Shrinking the
 * canvas frees them, but only while its context still works, so shrink it before losing the context.
 */
export function freeRenderer(
  renderer: Pick<WebGLRenderer, 'dispose' | 'domElement' | 'forceContextLoss'>,
) {
  renderer.dispose()
  renderer.domElement.width = renderer.domElement.height = 1
  renderer.forceContextLoss()
}

export function createBoard(
  game: HTMLElement,
  reduced: MediaQueryList,
  images: Images = new Map(),
) {
  const renderer = new WebGLRenderer({ alpha: true, antialias: true })
  const canvas = renderer.domElement
  canvas.id = 'board'
  canvas.setAttribute('aria-hidden', 'true')
  const handLayer = new CSS3DRenderer()
  handLayer.domElement.className = 'printed-hand'
  handLayer.domElement.setAttribute('aria-hidden', 'true')
  game.prepend(canvas, handLayer.domElement)
  const scene = new Scene()
  const camera = new PerspectiveCamera(40, 1, 10, 2500)
  const distance = 1150,
    angle = 0.24
  camera.position.set(0, -distance * Math.sin(angle), distance * Math.cos(angle))
  camera.lookAt(0, 0, 0)
  camera.updateMatrixWorld()
  const ray = new Raycaster()
  const plane = new Plane(new Vector3(0, 0, 1), 0)
  const nodes = new Map<string, Piece>()
  let palette: ReturnType<typeof cardStyle>
  let paintKey = 0
  let options: Settings = { spread: 0.78 },
    disposed = false
  let rect: DOMRect,
    frame: number | undefined,
    drag: Gesture | null,
    speed: number,
    lift: number,
    combatLine: number
  let hovered: Card | undefined
  let lifting = false
  const dpr = Math.min(devicePixelRatio, 3)
  renderer.setPixelRatio(dpr)
  const { makeNode, surface, release, dispose: disposeMeshes } = meshes(scene, nodes, images, dpr)

  function aim(x: number, y: number) {
    ray.setFromCamera(
      new Vector2(((x - rect.left) * 2) / rect.width - 1, 1 - ((y - rect.top) * 2) / rect.height),
      camera,
    )
  }
  function onTable(x: number, y: number, z: number) {
    aim(x, y)
    plane.constant = -z
    return ray.ray.intersectPlane(plane, new Vector3())
  }
  function hit(x: number, y: number, skip?: HTMLElement | null): HTMLElement | undefined {
    if (!rect) {
      return
    }
    aim(x, y)
    const faces = Array.from(nodes.values())
      .filter((n) => n.group.visible && n.el !== skip)
      .map((n) => n.face)
    const el = ray.intersectObjects(faces, false)[0]?.object.userData['el']
    if (el || skip) {
      return el
    }
    // Let the player re-grab the returning blocker at its vacant origin.
    for (const n of nodes.values()) {
      const b = n.base
      if (
        n.motion &&
        n.kind === 'blocker' &&
        Math.abs(x - b.x) < b.w / 2 &&
        Math.abs(y - b.y) < b.h / 2
      ) {
        return n.el
      }
    }
    return undefined
  }
  function request() {
    if (!disposed) {
      frame ??= requestAnimationFrame(render)
    }
  }
  function place(node: Placed, p: Pose) {
    const point = onTable(p.x, p.y, p.z)
    if (point) {
      positionModel(node, p, point)
    }
  }

  const { exits, incoming, outgoing, clearTransfers, transfer } = zoneTransfers(
    game,
    nodes,
    release,
  )
  const { flights, strike, clearCombat, paintCombat } = combatAnimation(
    nodes,
    canvas,
    reduced,
    makeNode,
    release,
    place,
    request,
  )
  let hoverFrame: number | undefined
  function render(now: number) {
    window.clearTimeout(hoverFrame)
    let hovering = false
    const fan = lifting && !drag && hovered ? nodes.get('hand/' + hovered.id) : undefined
    if (frame != null) {
      cancelAnimationFrame(frame)
    }
    frame = undefined
    // A detached or empty board has no table to draw on until the next sync.
    if (disposed || !rect?.width || !rect.height) {
      return
    }
    let ready = true,
      missing = false
    const targeting = game.parentElement?.dataset['phase'] === 'target'
    for (const node of nodes.values()) {
      const { base, el } = node
      const image = images.get(node.card.art)
      if (node.card.art && image === undefined) {
        ready = false
      } else if (!image?.naturalWidth) {
        missing = true
      }
      node.handFace?.host.toggleAttribute('data-lifted', node === fan)
      surface(node, drag, palette, paintKey, hovered, targeting)
      const motion = node.motion
      let p: Pose = base
      if (motion) {
        const { t, pose } = interpolate(motion, now, speed)
        p = pose
        if (t < 1) {
          request()
        }
        if (t === 1) {
          node.motion = null
        }
      } else if (node.selected) {
        p = lifted(base)
      } else if (
        node.card.flying &&
        options.wide &&
        !reduced.matches &&
        !node.card.tapped &&
        !base.clipped &&
        !flights.size &&
        !drag
      ) {
        p = drift(base, now, node.card.id)
        hovering = true
      }
      if (node.kind === 'hand' && (drag?.hand || fan || (node.lastFrame != null && !motion))) {
        p = inHand(node, now, drag, fan, rect, reduced, request)
      } else if (drag?.el === el) {
        // Stop at the midline even when the defender has no creatures.
        const target =
          drag.hover &&
          (
            nodes.get('attacker/' + drag.hover.dataset['id']) ??
            nodes.get('support/' + drag.hover.dataset['id'])
          )?.base
        const y = combatLine + base.h * 0.465
        const x =
          target?.x ??
          Math.min(rect.right - base.w * 0.59, Math.max(rect.left + base.w * 0.59, drag.x))
        const approach = Math.max(
          0,
          Math.min(1, (base.y - drag.y) / Math.max(1, base.y - combatLine)),
        )
        p = {
          x,
          y: Math.max(y, drag.y - base.h * 0.31),
          z: 85 - approach * 37,
          pitch: 0.22,
          roll: target ? 0 : Math.max(-0.18, Math.min(0.18, (x - base.x) / 800)),
          yaw: target ? 0 : 0.055,
          fit: 1 - approach * 0.265,
        }
      } else if (drag?.hover === el) {
        p = { ...base, y: base.y + 4, z: 12, pitch: 0.06 }
      }
      const arriving = motion?.arrival && now < motion.start
      node.group.visible = node.shadow.visible = !arriving && !base.clipped
      if (arriving) {
        el.dataset['arriving'] = 'true'
      } else if (el.dataset['arriving']) {
        delete el.dataset['arriving']
      }
      hovering = node.effects?.draw(now, reduced.matches, request) || hovering
      if (node.effects) {
        p = node.effects.pose(p, now, reduced.matches, request, !!node.motion || !!drag)
      }
      node.current = p
      place(node, p)
    }
    paintCombat(now)
    // Incoming cards cross their neighbours. The entire fan settles together.
    const dealing = Array.from(nodes.values()).some((n) => n.kind === 'hand' && n.motion)
    for (const n of nodes.values()) {
      n.el.toggleAttribute(
        'data-moving',
        n.kind === 'hand' ? dealing : !!n.motion || flights.has(n.card.id) || !!n.combatPosition,
      )
    }
    for (const [n, motion] of exits) {
      const { t, pose } = interpolate(motion, now, speed)
      if (t >= 1 || reduced.matches) {
        exits.delete(n)
        release(n)
      } else {
        place(n, pose)
        request()
      }
    }
    // The context can be lost before its event arrives. Draw again once it is restored.
    if (!renderer.getContext().isContextLost()) {
      renderer.render(scene, camera)
      handLayer.render(scene, camera)
    }
    // Idle motion is decorative. It never delays a command or a settled frame.
    if (hovering && frame == null && !disposed && !renderer.getContext().isContextLost()) {
      hoverFrame = window.setTimeout(request, 55)
    }
    canvas.dataset['drag'] = drag?.el.dataset['id'] ?? ''
    canvas.dataset['moving'] = String(frame != null)
    canvas.dataset['art'] = ready ? (missing ? 'missing' : 'ready') : 'loading'
  }
  function lifted(base: Base) {
    if (options.deal) {
      return { ...base, y: base.y - 6, z: base.z + 16 }
    }
    return { ...base, y: base.y - lift, z: base.z + lift * 4, yaw: 0.05, pitch: 0.21, roll: -0.08 }
  }

  function sync(find: (id: number) => Card, height: number, duration: number, settings: Settings) {
    const dealing = options.deal !== settings.deal
    const style = getComputedStyle(game)
    const next = cardStyle(style)
    if (JSON.stringify(next) !== JSON.stringify(palette)) {
      paintKey++
    }
    palette = next
    const choiceGap = parseFloat(style.getPropertyValue('--gap')) || BOARD_DEFAULTS.gap
    const place = cssTime(style.getPropertyValue('--place'), BOARD_DEFAULTS.place)
    const deal = cssTime(style.getPropertyValue('--deal'), BOARD_DEFAULTS.deal)
    options = settings
    lift = height
    speed = duration
    const box = canvas.getBoundingClientRect()
    // A hidden or detached board has no table to project onto. Keep the last size.
    if (disposed || !box.width || !box.height) {
      clearTransfers()
      return
    }
    const resized = !rect || rect.width !== box.width || rect.height !== box.height
    rect = box
    if (resized) {
      clearCombat()
      clearTransfers()
      renderer.setSize(rect.width, rect.height, false)
      handLayer.setSize(rect.width, rect.height)
      camera.fov = (2 * Math.atan(rect.height / (2 * distance)) * 180) / Math.PI
      camera.aspect = rect.width / rect.height
      camera.updateProjectionMatrix()
    }
    const populated = nodes.size > 0
    const seen = new Set()
    combatLine = game.querySelector('#crossing')!.getBoundingClientRect().top
    const start = performance.now()
    for (const row of game.querySelectorAll<HTMLElement>('.row,.lands,#choices,#hand')) {
      if (row.hidden) {
        continue
      }
      const lane = row.getBoundingClientRect()
      if (!lane.width || !lane.height) {
        continue
      }
      for (const [i, { kind, el, card, base, width, left }] of layoutRow(
        row,
        lane,
        find,
        options,
        choiceGap,
      ).entries()) {
        // Clip native buttons to the visible card so focus cannot scroll the
        // board when part of the hand extends below the viewport.
        Object.assign(el.style, {
          left: left + 'px',
          top: base.y - lane.y - base.h / 2 + 'px',
          width: width + 'px',
          height: Math.min(base.h, rect.bottom - base.y + base.h / 2) + 'px',
          zIndex: Math.round(base.z),
        })
        // Opening cards are upright, fully exposed DOM faces in these slots.
        if (kind === 'hand' && options.front && options.deal) {
          continue
        }
        const id = (kind === 'attachment' ? 'support' : kind) + '/' + card.id
        const a = onTable(base.x, base.y, base.z)
        const b = onTable(base.x + 1, base.y, base.z)
        if (base.w < 1 || base.h < 1 || !a || !b) {
          continue
        }
        seen.add(id)
        loadArt(card.art, images, request)
        const previous = nodes.get(id)
        const node: Piece = previous ?? { ...makeNode(), base, unit: 1, card, el, kind }
        nodes.set(id, node)
        const unit = a.distanceTo(b)
        const regrouped =
          !!previous &&
          (node.card.attachedTo !== card.attachedTo ||
            node.card.attachments?.length !== card.attachments?.length ||
            ((kind === 'attachment' || card.attachments?.length) &&
              (node.base.x !== base.x || node.base.y !== base.y)))
        const turning = node.card.tapped !== card.tapped
        const old = previous?.base
        const oldUnit = node.unit
        Object.assign(node, { card, el, kind, base, unit })
        if (kind === 'hand') {
          node.handFace ??= addHandFace(node)
          node.handFace.update(node, !!options.wide)
          node.face.material.visible = false
        }
        // Alpha blending must not depend on which card was re-created last.
        node.shadow.renderOrder = i
        node.face.userData['el'] = el
        const selected = el.classList.contains('selected')
        const to = selected ? lifted(base) : base
        const reflow =
          kind === 'hand' &&
          old &&
          (dealing || old.x !== base.x || old.y !== base.y || old.w !== base.w)
        if (resized || reduced.matches) {
          node.motion = null
        } else if (turning && old) {
          // The tapped texture has landscape dimensions. Rotate from its previous orientation.
          node.motion = {
            turn: true,
            start,
            from:
              kind === 'land'
                ? { ...old, yaw: old.yaw + ((card.tapped ? 1 : -1) * Math.PI) / 2 }
                : (node.current ?? old),
            to,
            duration: place,
          }
        } else if (
          !old &&
          (kind === 'attacker' ||
            kind === 'blocker' ||
            kind === 'support' ||
            kind === 'attachment') &&
          options.arrival &&
          options.arrival.start > start &&
          (options.arrival.id === card.id || options.arrival.ability) &&
          !el.classList.contains('possible')
        ) {
          // The object already exists in the action projection. Hand off its
          // visible face only as the preceding stack item leaves the table.
          const { start: land, duration } = options.arrival
          node.motion = {
            arrival: true,
            start: land,
            duration,
            from: { ...base, y: base.y + (kind === 'attacker' ? 36 : -36), fit: 0.54, z: 32 },
            to,
          }
        } else if (
          old &&
          node.current &&
          (selected !== node.selected || node.returning || reflow || regrouped)
        ) {
          const from = {
            ...node.current,
            fit: ((node.current.fit ?? 1) * old.w * oldUnit) / (base.w * unit),
          }
          node.motion =
            reflow && dealing
              ? { start: start + i * 11, from, to, dealing: true, duration: deal }
              : { start: Math.max(start, node.holdUntil ?? 0), from, to }
        }
        const entry = incoming.get(card.id)
        if (entry && !resized && !reduced.matches && !settings.deal) {
          node.motion = {
            ...entry,
            to,
            from: entry.token
              ? { ...base, fit: 0.08, z: 33, roll: 0.38 }
              : arrivalStart(entry, base.w * unit),
          }
        }
        if (!node.handFace) {
          node.effects ??= new CardEffects(node)
          node.effects.sync(start, !old && !resized && populated, place)
        }
        node.selected = selected
        node.returning = false
      }
    }
    for (const [id, n] of nodes) {
      if (seen.has(id)) {
        continue
      }
      const exit = outgoing.get(n.card.id)
      if (exit && !flights.has(n.card.id) && !resized && !reduced.matches) {
        exits.set(n, exit)
      } else {
        release(n)
      }
      nodes.delete(id)
    }
    incoming.clear()
    outgoing.clear()
    render(start)
  }

  function move(pointer: Gesture | null) {
    if (drag && !pointer) {
      for (const n of nodes.values()) {
        if ((drag.hand && n.kind === 'hand') || drag.el === n.el || drag.hover === n.el) {
          n.returning = true
        }
        // Give a confirmed drop a moment to arrive before easing back home.
        if (drag.committing && drag.el === n.el) {
          n.holdUntil = performance.now() + 120
        }
        n.lastFrame = undefined
      }
    }
    drag = pointer
    request()
  }
  // Unlike DOM text, a cached card texture keeps fallback glyphs until repainted.
  function letteringReady() {
    paintKey++
    if (rect) {
      request()
    }
  }
  document.fonts.addEventListener('loadingdone', letteringReady)
  function finish() {
    clearCombat()
    clearTransfers()
    for (const n of nodes.values()) {
      n.effects?.finish()
      n.motion = null
    }
    render(performance.now())
  }

  function dispose() {
    clearTransfers()
    disposed = true
    window.clearTimeout(hoverFrame)
    clearCombat()
    if (frame != null) {
      cancelAnimationFrame(frame)
    }
    document.fonts.removeEventListener('loadingdone', letteringReady)
    for (const n of nodes.values()) {
      release(n)
    }
    disposeMeshes()
    canvas.remove()
    freeRenderer(renderer)
    handLayer.domElement.remove()
  }
  return {
    preview(card?: Card, lift = false) {
      if (hovered !== card || lift !== lifting) {
        lifting = lift
        hovered = card
        request()
      }
    },
    transfer(routes: Transfer[]) {
      if (rect && !reduced.matches) {
        transfer(routes)
      }
    },
    clearTransfers,
    request,
    sync,
    hit,
    move,
    finish,
    dispose,
    strike,
    contactRect(id: number) {
      const f = flights.get(id)
      if (!f) {
        return
      }
      const { w, h } = f.base
      return new DOMRect(f.x - w / 2, f.y - h / 2, w, h)
    },
    clearCombat,
  }
}
