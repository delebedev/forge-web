import { bindBattlefieldZoom } from './battlefield-zoom'
import { observeTable } from './observe-table'
import { bindCommands } from './commands'
import { BOARD_VIEW_DEFAULTS } from '@features/match/board/board-view'
import { unofferedTargetNotice } from './target-notice'
import { blockTap, blockerFull, dragTargets } from './block-tap'
import type { OfferMenu } from './casting'
import { desktop } from './desktop'
import { surfaceElements } from './dom'
import { WIDE_TABLE_QUERY } from './wide-table'
import { createPieces, requiresMenu, optionsFor as legalTargets } from './pieces'
import { drawConnections, observeHighlights } from './connections'
import { createReader } from './reader'
import { createBoard } from './scene'
import type { TableFrame } from './session'
import { seatName, type Scene } from './projection'
import { bindGestures, type Gesture } from './gestures'
import { arrangeFooter, drawControls, openingControls } from './controls'
import { createPlayback, type RecapLabel } from './playback'
import { createTimeline } from './timeline'
import { createPresentation } from './motion'
import { createFeedback } from './feedback'
import { createTable, drawFace, mountInspection } from './engine'
import { createSeats } from './seats'
import { createOpponentFields } from './opponent-fields'
import { BOARD_DEFAULTS, cssTime } from './animation'
import { trackBoardGraphics } from '@shared/observability/analytics'
import template from './surface.html?raw'

// A browser without WebGL fails every mount alike. Report it once per page.
let unavailableReported = false

// React owns the route, chrome and the live decision. The renderer owns the
// lifetime of the canvas and its matching, keyboard-accessible card targets.
export function mountSurface(
  body: HTMLElement,
  silent: boolean,
  onRecap: (label: RecapLabel | null, anchor?: DOMRect) => void,
  fallback: boolean,
  onContextLoss: () => void,
) {
  body.innerHTML = template
  const abort = new AbortController()
  const { signal } = abort
  const byId = surfaceElements(body)
  const game = byId('game')
  const wide = matchMedia(WIDE_TABLE_QUERY)
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  body.dataset['installed'] = String(
    Boolean(
      (navigator as Navigator & { standalone?: boolean }).standalone ||
      matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches,
    ),
  )
  let world: ReturnType<typeof createBoard> | undefined
  let lost: ReturnType<typeof setTimeout> | undefined
  let unavailable = false
  try {
    if (!fallback) {
      world = createBoard(game, reduced)
      const canvas = game.querySelector('canvas')!
      // The browser usually restores a lost context, and the same board draws
      // again. Switch to the card buttons only if it does not come back.
      canvas.addEventListener(
        'webglcontextlost',
        () => {
          trackBoardGraphics('lost')
          clearTimeout(lost)
          lost = setTimeout(() => {
            trackBoardGraphics('fallback')
            onContextLoss()
          }, 3000)
        },
        { signal },
      )
      canvas.addEventListener(
        'webglcontextrestored',
        () => {
          clearTimeout(lost)
          trackBoardGraphics('restored')
          refresh()
        },
        { signal },
      )
      signal.addEventListener('abort', () => clearTimeout(lost))
    }
  } catch {
    // Keep the same decisions available on browsers without WebGL.
    world = undefined
    unavailable = true
    if (!unavailableReported) {
      unavailableReported = true
      trackBoardGraphics('unavailable')
    }
  }
  body.dataset['renderer'] = world ? 'three' : 'dom'
  // The notice sits over the opponent's lands, so it explains the layout and then leaves.
  byId('graphics').hidden = !unavailable
  if (unavailable) {
    const notice = setTimeout(() => (byId('graphics').hidden = true), 8000)
    signal.addEventListener('abort', () => clearTimeout(notice))
  }
  const table = createTable()
  const feedback = createFeedback(silent, signal)
  let scene: Scene
  let selected: number | null = null
  let team: number[] | undefined
  let looking = false
  let viewingBoard = false
  const promptLayer = byId('prompt')
  const front = () => body.dataset['deal'] === 'front'
  const choosing = () => ['mulligan', 'bottom'].includes(scene?.phase)
  const phone = matchMedia('(orientation: landscape) and (max-height: 589px)')

  const pieces = createPieces(byId, refresh, drawFace, !world)
  const { find } = pieces
  let view = BOARD_VIEW_DEFAULTS
  let replayView = false
  const reader = createReader(
    byId,
    () => (menu ? { ...scene, readOnly: true } : scene),
    pieces.lookup,
    (host, card) =>
      drawFace(host, card, {
        replay: replayView,
        hideCardArt: view.hideCardArt,
      }),
    () => table.pass(),
  )
  const { showCard, showZones } = reader
  reader.bindDismiss(phone)
  const seats = createSeats(byId, body, showCard, showZones, (shown, id, key) => {
    if (scene === shown && !game.inert && !menu && !viewingBoard) {
      table.play(id, key)
    }
  })
  const opponentFields = createOpponentFields(byId, (seat) => {
    const compact = phone.matches || matchMedia('(max-width:599px)').matches
    seats.browse(seat.player.seatId, scene)
    showZones('enemy')
    byId('zone-title').textContent =
      (compact ? (seat.compactName ?? seatName(seat)) : seatName(seat)) + ' zones'
  })
  const timeline = createTimeline(byId, {
    wide,
    silent,
    signal,
    world: () => world,
    reduced,
  })
  function drawLinks(pointer?: Gesture) {
    // The board has already drawn this update with the previous combat light.
    if (drawConnections(byId, scene, pointer, !world)) {
      world?.request()
    }
  }
  observeHighlights(byId, signal, () => scene, world?.request)

  const optionsFor = (id: number) => legalTargets(scene, id)

  for (const seat of ['own', 'enemy'] as const) {
    byId(seat + '-zones').onclick = () => showZones(seat)
  }
  byId('view-board').onclick = () => peek(true)
  byId('return-prompt').onclick = () => peek(false)
  function peek(on: boolean) {
    if (!choosing()) {
      return
    }
    releaseGesture()
    viewingBoard = on
    updateOpening()
    refresh()
    byId(on ? 'return-prompt' : 'headline').focus({ preventScroll: true })
  }

  function updateOpening() {
    seats.render(scene)
    bindSeatCommands()
    const deal = choosing()
    openingControls(byId, body, deal ? (viewingBoard ? 'board' : 'front') : 'off')
    byId('look').hidden = deal
  }
  function updateBoard() {
    if (!scene) {
      return
    }
    const style = getComputedStyle(body)
    world?.sync(
      body.dataset['cardArt'] === 'off' ? (id) => ({ ...find(id), art: '' }) : find,
      parseFloat(style.getPropertyValue('--lift')) || BOARD_DEFAULTS.lift,
      cssTime(style.getPropertyValue('--speed'), BOARD_DEFAULTS.speed),
      {
        sparsePuzzle: style.getPropertyValue('--puzzle-hand') !== '',
        spread: wide.matches ? 0.95 : 0.78,
        wide: wide.matches,
        shelf: phone.matches,
        arrival: timeline.arrival,
        outsideCount: choosing() ? 0 : scene.outside.length,
        deal: choosing() && !viewingBoard,
        front: front(),
      },
    )
  }
  function refresh() {
    if (signal.aborted) {
      return
    }
    if (!scene) {
      return
    }
    const layout = wide.matches ? 'table' : phone.matches ? 'landscape' : 'reach'
    body.dataset['layout'] = wide.matches ? 'table' : 'reach'
    pieces.mark(scene, {
      selected,
      team,
      looking,
      reach: !wide.matches,
      assignedChoice: scene.phase === 'damage',
    })
    byId('look').setAttribute('aria-pressed', String(looking))
    drawControls(byId, {
      scene,
      selected,
      team,
      looking,
      viewingBoard,
      layout,
      front: front(),
      find,
    })

    arrangeFooter(byId, body, scene, wide.matches, phone.matches)
    desktopView.update(scene)
    if (!front()) {
      promptLayer.style.setProperty('--commands', game.querySelector('footer')!.offsetWidth + 'px')
    }
    redraw()
  }

  function redraw() {
    updateBoard()
    drawLinks()
  }

  let menu: OfferMenu | undefined
  function drawDecision() {
    const answers = byId('answers')
    answers.hidden = !scene.choice && !menu && !scene.recordedPrompt
    table.drawChoice(
      answers,
      byId('assign'),
      scene,
      game.inert,
      showCard,
      (card) => {
        if (wide.matches) {
          desktopView.preview(card)
        }
      },
      menu,
    )
  }
  function receive(next: Scene) {
    if (signal.aborted) {
      return
    }
    const prev = scene
    if (prev?.decisionKey !== next.decisionKey || prev.busy !== next.busy) {
      gestures.transition(next)
    }
    if (prev?.phase !== next.phase) {
      viewingBoard = false
    }
    scene = next
    body.dataset['phase'] = scene.phase
    body.dataset['busy'] = String(scene.busy)
    if (prev?.decisionKey !== scene.decisionKey || game.inert || scene.busy) {
      menu = undefined
    }
    drawDecision()
    if (prev?.decisionKey !== scene.decisionKey) {
      // A live drawer follows the current seat across presentation beats.
      // A new question or a lost permission takes precedence over browsing.
      reader.transition(scene)
      selected = null
      team = undefined
      looking = false
    }
    opponentFields(scene)
    observeLanes()
    updateOpening()
    pieces.render(scene)
    refresh()
    if (prev?.busy && !scene.busy) {
      gestures.flushBlocks()
    }
    if (
      !scene.readOnly &&
      !scene.busy &&
      scene.promptKind &&
      !scene.choice &&
      !scene.optional &&
      (prev?.promptKind !== scene.promptKind || prev.readOnly) &&
      !game.inert &&
      !document.querySelector('dialog[open]')
    ) {
      const title = byId('headline')
      title.tabIndex = -1
      title.focus({ preventScroll: true })
    }
  }
  byId('look').onclick = () => {
    looking = !looking
    refresh()
  }
  function select(id: number, attackers?: number[]) {
    team = attackers
    selected = selected === id ? null : id
    refresh()
  }
  function attack(id: number, to?: number | 'opponent') {
    if (scene.phase !== 'attack' || scene.busy) {
      return
    }
    const options = scene.attackOptions.filter((a) => a.from === id)
    const option =
      to != null
        ? options.find((a) => a.to === to)
        : options.length === 1
          ? options[0]
          : options.find((a) => a.selected)
    if (option) {
      return void table.attack((selected === id && team) || find(id).pileIds || [id], option.key)
    }
    if (to == null) {
      select(id)
    }
  }
  function activate(id: number) {
    const card = find(id)
    if (looking) {
      looking = false
      refresh()
      return showCard(card)
    }
    if (card.phasedOut || scene.readOnly || scene.busy || viewingBoard || menu || scene.choice) {
      return desktopView.readBeside(card) || showCard(card)
    }
    if (scene.phase === 'block') {
      const tap = blockTap(scene, selected, id)
      if (tap === 'select') {
        return select(id)
      }
      if (tap) {
        return table.choose(...tap)
      }
    }
    if (scene.phase === 'attack') {
      if (selected != null && optionsFor(selected).includes(id)) {
        return attack(selected, id)
      }
      if (scene.attackable.includes(id)) {
        return attack(id)
      }
    }
    if (scene.playable.includes(id) || scene.manaSources?.includes(id)) {
      if (scene.phase === 'bottom' || scene.phase === 'select') {
        return table.toggle(id)
      }
      const offers = scene.actions.filter((a) => a.id === id)
      if (offers.length && !requiresMenu(scene, card, offers.length)) {
        return table.play(id, offers[0].key)
      }
      if (offers.length) {
        const choice = {
          card,
          offers,
          close(key?: string) {
            if (menu !== choice) {
              return
            }
            menu = undefined
            drawDecision()
            if (key) {
              table.play(id, key)
            }
          },
        }
        menu = choice
        drawDecision()
      }
      return
    }
    if (scene.targets.includes(id)) {
      return table.target(id)
    }
    if (scene.targetPrompt) {
      byId('hint').textContent = unofferedTargetNotice(scene.targetPrompt, card)
      return
    }
    showCard(card)
  }
  const bindSeatCommands = bindCommands(
    byId,
    table,
    () => ({ scene, selected, looking, blocked: viewingBoard || !!menu }),
    select,
    () => {
      looking = false
      refresh()
    },
    (seat) => {
      const offered = scene.targetPrompt?.candidates.some(
        (c) => c.isPlayer && c.targetInstanceId === seat,
      )
      if (!looking && offered) {
        void table.target(seat, true)
      } else if (seat === scene.viewerSeatId) {
        showZones('own')
      } else if (!looking && scene.phase === 'attack' && selected != null) {
        void attack(selected, scene.seats.length ? seat : 'opponent')
      }
    },
  )
  let inspectHistory: TableFrame['onHistory']
  const desktopView = desktop(
    byId,
    wide,
    pieces.lookup,
    (host) => mountInspection(host, () => ({ replay: replayView, hideCardArt: view.hideCardArt })),
    showCard,
    () => !!menu || !!gestures.active || viewingBoard,
    signal,
    () => playback.replay(),
    (card, lift) => world?.preview(card, lift),
    () => !!world,
    () => inspectHistory,
  )
  const gestures = bindGestures(
    byId,
    {
      get scene() {
        return scene
      },
      get world() {
        return world
      },
      get feedback() {
        return feedback
      },
      get looking() {
        return looking || !!menu
      },
      activate(id, direct) {
        const tap = !direct && phone.matches && !looking && !menu && !viewingBoard
        if (tap && reader.inspectTap(find(id), (cardId) => void activate(cardId))) {
          return
        }
        void activate(id)
      },
      spell(id, target) {
        const entry = scene.stack.find((s) => s.id === id)
        if (!entry) {
          return
        }
        if (target) {
          void table.target(id)
        } else {
          showCard(entry.source, entry.context)
        }
      },
      optionsFor: (id) => dragTargets(scene, id),
      assigned: (id) => blockerFull(scene, id),
      inspect: (id) => showCard(find(id)),
      name: (id) => find(id).name,
      choose: (from, to) => {
        if (scene.phase === 'attack') {
          void attack(from, to)
        } else if (typeof to === 'number') {
          void table.choose(from, to)
        }
      },
      updateBoard,
      drawLinks,
    },
    signal,
  )
  const releaseGesture = gestures.release
  bindBattlefieldZoom(game, gestures.cancelGesture, redraw, signal, phone)

  const observeLanes = observeTable(byId, wide, signal, {
    resize: gestures.resize,
    refresh,
    updateBoard,
    drawLinks() {
      if (scene) {
        drawLinks()
      }
    },
  })
  const practice = !!body.parentElement?.querySelector('[data-practice-controls]')
  const recap = byId('play-recap')
  const playback = createPlayback(game, timeline, feedback, receive, reduced, (label) => {
    // Playback makes the entire game inert. Keep its exit outside the game at the same spot.
    const anchor =
      label === 'Stop replay' && (inspectHistory || practice)
        ? recap.getBoundingClientRect()
        : undefined
    recap.hidden = silent || !(label === 'Replay combat' || label === 'Replay resolution')
    recap.textContent = inspectHistory || practice ? '▶ Replay last action' : label
    recap.setAttribute(
      'aria-label',
      inspectHistory || practice ? 'Replay last action' : (label ?? ''),
    )
    recap.title = label ?? ''
    onRecap(label, anchor?.width ? anchor : undefined)
  })
  recap.onclick = playback.replay
  document.addEventListener(
    'keydown',
    (event) => {
      if (event.key === 'Escape' && playback.replaying) {
        event.preventDefault()
        event.stopImmediatePropagation()
        playback.replay()
      }
    },
    { signal, capture: true },
  )
  const effects = createPresentation(feedback, playback)
  document.addEventListener(
    'visibilitychange',
    () => {
      releaseGesture()
      if (document.hidden) {
        playback.interrupt()
      } else {
        playback.restore()
        world?.finish()
      }
    },
    { signal },
  )
  return {
    replay: playback.replay,
    readAt: desktopView.readAt,
    update(frame: TableFrame) {
      if (signal.aborted) {
        return
      }
      inspectHistory = frame.onHistory
      view = frame.view
      replayView = !!frame.spectator
      body.dataset['cardArt'] = view.hideCardArt ? 'off' : 'on'
      effects.observe(frame.board)
      const next = table.update(frame)
      playback.present(next)
    },
    dispose() {
      abort.abort()
      releaseGesture()
      reader.close()
      desktopView.clear()
      pieces.reset()
      seats.dispose()
      effects.reset()
      table.dispose()
      world?.dispose()
    },
  }
}
