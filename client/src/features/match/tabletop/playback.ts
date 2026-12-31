import { TURN_HANDOFF_MS } from '@engine/state/presentation-queue'
import { CASUALTY_MS, CONTACT_MS } from '@engine/state/presentation-policy'
import type { Scene } from './projection'
import type { MotionFrame } from './motion'
import type { createTimeline } from './timeline'
import type { createFeedback } from './feedback'

/** `unnamed` is a land announced before its name had loaded, and who played it. */
type Beat = {
  ms: number
  label?: string
  kind?: string
  unnamed?: { land: number; player: string }
}
export type RecapNotice =
  | { label: 'Replay combat' | 'Replay resolution' | 'Replay last action' }
  | {
      label: 'Stop replay'
      position: Pick<Scene, 'turn' | 'myTurn' | 'turnTitle' | 'phaseName' | 'step' | 'promptKind'>
    }
type Frame = { scene: Scene; motion: MotionFrame; at: number; beat?: Beat }
const key = (s: Scene) => s.links.map((a) => a.from + '>' + a.to).join('/')

export function recapControl(
  button: HTMLElement,
  silent: boolean,
  hasReturn: () => boolean,
  notify: (notice: RecapNotice | null, anchor?: DOMRect) => void,
) {
  let last: RecapNotice['label'] | undefined
  let anchor: DOMRect | undefined
  return (notice: RecapNotice | null) => {
    const label = notice?.label
    if (label === 'Stop replay' && label === last) {
      notify(notice, anchor)
      return
    }
    const hasDestination = hasReturn()
    // Playback makes the game inert. Keep its exit in the same spot, outside the game.
    const exit =
      label === 'Stop replay' && hasDestination ? button.getBoundingClientRect() : undefined
    anchor = exit?.width ? exit : undefined
    button.hidden = silent || !(label === 'Replay combat' || label === 'Replay resolution')
    button.textContent = hasDestination ? '▶ Replay last action' : (label ?? '')
    button.setAttribute('aria-label', hasDestination ? 'Replay last action' : (label ?? ''))
    button.title = label ?? ''
    if (label !== last) {
      last = label
      notify(notice, anchor)
    }
  }
}

/** Several players can block in one combat. Name one only when no other does. */
function blockerName(scene: Scene): string {
  const owners = new Set(
    scene.pairs.map(([from]) => scene.attackers.find((c) => c.id === from)?.controller),
  )
  const [owner] = owners
  const name = owners.size === 1 && owner !== undefined && scene.names?.get(owner)
  return name || (scene.names && scene.seats.length ? 'An opponent' : scene.rival)
}

// Labels follow visible events. They never delay an answer or consume
// priority, even if the store presents a cast and the response together.
function beatFor(prev: Scene | undefined, scene: Scene, motion: MotionFrame): Beat | undefined {
  if (scene.spectator || scene.phase === 'done') {
    return
  }
  const { timing } = motion
  if (scene.contact && motion.strikes.length) {
    return { ms: CONTACT_MS }
  }
  if (prev?.contact && prev.contact.seq === scene.presentationSeq) {
    return { ms: motion.transfers.length ? CASUALTY_MS : timing.combat - CONTACT_MS }
  }
  const top = scene.stack[0]
  const other = !scene.myTurn
  const caster = top?.player ?? scene.rival
  if (scene.turnHandoff || (prev?.turn && scene.turn > 0 && scene.turn !== prev.turn)) {
    return {
      ms: TURN_HANDOFF_MS,
      kind: 'turn',
      label: scene.turnTitle + ' · ' + scene.turn,
    }
  }
  if (top && !top.pending && !top.mine && !prev?.stack.some((c) => c.id === top.id && !c.pending)) {
    return {
      ms: 1200,
      kind: 'cast',
      label: top.copy
        ? caster + '’s copy of ' + top.source.name
        : top.ability
          ? top.source.name + ' · Ability'
          : caster + ' casts ' + top.source.name,
    }
  }
  if (!prev || scene.phase !== 'watch') {
    return
  }
  if (
    scene.links.length &&
    key(scene) !== key(prev) &&
    scene.stack.every((c) => scene.links.some((a) => a.from === c.id))
  ) {
    return { ms: timing.resolve }
  }
  if (prev.stack[0] && !prev.stack[0].mine && !scene.stack.some((c) => c.id === prev.stack[0].id)) {
    return {
      ms: timing.resolve,
      kind: 'result',
      label:
        scene.history?.at(-1)?.id !== prev.history?.at(-1)?.id
          ? scene.history?.at(-1)?.text
          : undefined,
    }
  }
  const land = scene.enemyLands.find((c) => !prev.enemyLands.some((p) => p.id === c.id))
  if (land) {
    const player = scene.names?.get(land.controller) ?? scene.rival
    return {
      ms: timing.land + 300,
      kind: 'land',
      label: player + ' plays ' + land.name,
      unnamed: land.view.detailsPending ? { land: land.id, player } : undefined,
    }
  }
  if (motion.strikes.length) {
    return { ms: timing.combat }
  }
  if (
    other &&
    scene.attackers.some(
      (c) => c.attacking && !prev.attackers.some((p) => p.id === c.id && p.attacking),
    )
  ) {
    return { ms: timing.ability, kind: 'attack', label: scene.rival + ' attacks' }
  }
  if (!other && scene.pairs.length && !prev.pairs.length && prev.phase !== 'block') {
    return { ms: timing.tap, kind: 'block', label: blockerName(scene) + ' blocks' }
  }
  if (
    other &&
    scene.enemyLands.some(
      (c) => c.tapped && prev.enemyLands.some((p) => p.id === c.id && !p.tapped),
    )
  ) {
    return { ms: timing.tap }
  }
  if (other && scene.history?.at(-1)?.id !== prev.history?.at(-1)?.id) {
    return { ms: timing.resolve, kind: 'event', label: scene.history?.at(-1)?.text }
  }
  return undefined
}

// Keep one bounded passage between player decisions. Only public projections
// reach this layer. Playback has no worker, store or command bindings.
export function createPlayback(
  game: HTMLElement,
  timeline: ReturnType<typeof createTimeline>,
  audio: ReturnType<typeof createFeedback>,
  draw: (s: Scene) => void,
  reduced: MediaQueryList,
  onRecap: (notice: RecapNotice | null) => void,
) {
  const surface = game.parentElement!
  let pending: MotionFrame | undefined, live: Frame | undefined
  let recording: Frame[] = [],
    clip: Frame[] = []
  let latest: Scene | undefined
  let replaying = false
  // Only a manual recap can have a timer. Live frames arrive already paced
  // by the match store, including the final frame before player priority.
  let timer: number | undefined
  let announceTimer: number | undefined
  let announced: Beat | undefined
  let showingHandoff = false
  function interrupt() {
    clearTimeout(timer)
    timer = undefined
    clearTimeout(announceTimer)
    if (replaying) {
      game.inert = false
      delete surface.dataset['replay']
      replaying = false
      onRecap(null)
    }
    showingHandoff = false
    announced = undefined
    timeline.reset()
  }
  // A name can load after its land was announced, or after that caption has gone.
  // The recorded beats take it too, so that the recap says it.
  function nameLands(scene: Scene) {
    const beats = new Set([...recording, ...clip].map((frame) => frame.beat))
    for (const beat of beats.add(announced)) {
      const land = beat?.unnamed && scene.enemyLands.find((c) => c.id === beat.unnamed?.land)
      if (!beat?.unnamed || !land || land.view.detailsPending) {
        continue
      }
      beat.label = beat.unnamed.player + ' plays ' + land.name
      beat.unnamed = undefined
      if (beat === announced) {
        timeline.announce(beat.kind, beat.label)
      }
    }
  }
  function reset() {
    interrupt()
    recording = []
    clip = []
    live = undefined
    latest = undefined
    pending = undefined
    onRecap(null)
  }
  function reportReplayPosition(scene: Scene) {
    const { turn, myTurn, turnTitle, phaseName, step, promptKind } = scene
    onRecap({
      label: 'Stop replay',
      position: { turn, myTurn, turnTitle, phaseName, step, promptKind },
    })
  }
  function paint(frame: Frame) {
    if (document.hidden) {
      return
    }
    const beat = frame.beat
    if (showingHandoff && !frame.scene.turnHandoff) {
      timeline.announce()
    }
    showingHandoff = !!frame.scene.turnHandoff
    if (beat?.label) {
      clearTimeout(announceTimer)
      timeline.announce(beat.kind, beat.label)
      announced = beat
      if (!showingHandoff) {
        announceTimer = window.setTimeout(() => {
          announced = undefined
          timeline.announce()
        }, beat.ms)
      }
    }
    timeline.animate(frame.motion, frame.scene)
    if (replaying) {
      reportReplayPosition(frame.scene)
    }
    draw(frame.scene)
    if (!replaying) {
      audio.play(frame.motion.cues)
    }
  }
  function offerReplay() {
    if (reduced.matches || !latest || latest.busy || !clip.length) {
      onRecap(null)
    } else if (clip.some((f) => f.motion.strikes.length)) {
      onRecap({ label: 'Replay combat' })
    } else if (
      clip.some(
        (f, i) => f.scene.stack.length > (clip[i + 1]?.scene.stack.length ?? f.scene.stack.length),
      )
    ) {
      onRecap({ label: 'Replay resolution' })
    } else {
      onRecap({ label: 'Replay last action' })
    }
  }
  function restore() {
    if (!latest) {
      return
    }
    timeline.sync(latest)
    offerReplay()
    draw(latest)
  }
  function replay() {
    if (replaying) {
      interrupt()
      restore()
      return
    }
    if (!clip.length || !live || live.scene.busy || game.inert || reduced.matches) {
      return
    }
    interrupt()
    audio.stop()
    game.inert = true
    surface.dataset['replay'] = 'true'
    replaying = true
    const first = clip[0].scene
    // The clip can open the stack, hiding the button whose position the exit takes.
    reportReplayPosition(first)
    timeline.sync(first)
    draw(first)
    function advance(i: number) {
      const frame = clip[i]
      if (!frame) {
        interrupt()
        restore()
        return
      }
      paint(frame)
      timer = window.setTimeout(() => advance(i + 1), frame.beat?.ms ?? 410)
    }
    timer = window.setTimeout(() => advance(1), 180)
  }
  function stage(frame: MotionFrame) {
    if (pending) {
      frame.cues = [...new Set([...pending.cues, ...frame.cues])]
      frame.transfers.unshift(...pending.transfers)
      frame.payments.unshift(...pending.payments)
      frame.resolving.unshift(...pending.resolving)
      frame.hits.unshift(...pending.hits)
      if (!frame.strikes.length) {
        frame.strikes = pending.strikes
      }
    }
    pending = frame
  }
  function present(scene: Scene) {
    const motion = pending
    pending = undefined
    // Background tabs still receive authoritative decisions. Restore the
    // latest snapshot without replaying old transfers or sound on return.
    latest = scene
    if (document.hidden) {
      return
    }
    nameLands(scene)
    if (!motion || scene.recordedPrompt) {
      if (replaying) {
        interrupt()
      }
      timeline.sync(scene)
      draw(scene)
      return
    }
    const prev = live
    const now = performance.now()
    if (
      replaying &&
      (!scene.readOnly || scene.phase === 'done') &&
      scene.decisionKey === prev?.scene.decisionKey
    ) {
      live = { scene, motion, at: now }
      return
    }
    if (replaying) {
      interrupt()
    }
    const beat = beatFor(prev?.scene, scene, motion)
    const frame = { scene, motion, at: now, beat }
    live = frame
    if (game.inert) {
      draw(scene)
      return
    }
    if (prev && !prev.scene.busy && prev.scene.phase !== 'done') {
      recording = [{ ...prev, at: now - 150 }]
    }
    // A render during an engine burst can publish the same visible step
    // dozens of times. Only a fresh picture should spend time in a recap.
    const last = recording.at(-1)
    if (
      recording.length < 64 &&
      (!last ||
        scene.presentationSeq !== last.scene.presentationSeq ||
        scene.phase !== last.scene.phase ||
        beat ||
        motion.strikes.length ||
        motion.transfers.length ||
        motion.hits.length)
    ) {
      recording.push(frame)
    }
    if (!scene.busy && prev?.scene.busy) {
      clip = recording.some(
        (f) =>
          f.beat ||
          f.motion.transfers.length ||
          f.motion.strikes.length ||
          f.motion.hits.length ||
          f.scene.stack.length,
      )
        ? recording
        : []
      recording = []
    }
    offerReplay()
    paint(frame)
  }
  return {
    replay,
    stage,
    present,
    interrupt,
    restore,
    reset,
    get replaying() {
      return replaying
    },
  }
}
