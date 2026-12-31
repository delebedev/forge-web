import type { BoardLayout } from './wide-table'
import { markTarget } from './pieces'
import { blockEditHint, blockHint } from './block-tap'
import { type ById, escape, icon } from './dom'
import { opponentName, seatName, type Scene } from './projection'
import type { Card } from './cards'
import { freeCastOffer } from './free-cast'
type Context = {
  scene: Scene
  team?: number[] | undefined
  selected: number | null
  looking: boolean
  viewingBoard: boolean
  layout: BoardLayout
  front: boolean
  find: (id: number) => Card
}
function drawPlayerControls(byId: ById, scene: Scene, selected: number | null, looking: boolean) {
  for (const button of byId('game').querySelectorAll<HTMLButtonElement>(
    'button[data-player-seat]',
  )) {
    const id = Number(button.dataset['playerSeat'])
    const own = id === scene.viewerSeatId
    const seat = scene.seats.find((s) => s.player.seatId === id)
    const candidate = scene.targetPrompt?.candidates.find(
      (c) => c.isPlayer && c.targetInstanceId === id,
    )
    const defender = seat ? id : 'opponent'
    const canAttack =
      !own &&
      !looking &&
      scene.phase === 'attack' &&
      selected != null &&
      scene.attackOptions.some((a) => a.from === selected && a.to === defender)
    const canTarget = !looking && !!candidate
    button.disabled = !own && (scene.busy || (!canAttack && !canTarget))
    button.classList.toggle('possible', canTarget || canAttack)
    button.classList.toggle('chosen', !!candidate?.selected)
    if (candidate || (!seat && scene.phase === 'target')) {
      button.setAttribute('aria-pressed', String(!!candidate?.selected))
    } else {
      button.removeAttribute('aria-pressed')
    }
    if (canAttack) {
      button.dataset['defenderId'] = String(id)
    } else {
      delete button.dataset['defenderId']
    }
    if (candidate) {
      button.dataset['targetIndex'] = String(candidate.targetIdx)
    } else {
      delete button.dataset['targetIndex']
    }

    let label: string
    if (seat) {
      const action = canAttack ? 'Attack ' : canTarget ? 'Target ' : ''
      const name = own ? 'You' : seatName(seat)
      label =
        action +
        'Seat ' +
        id +
        ', ' +
        name +
        ', ' +
        seat.player.lifeTotal +
        ' life' +
        (own && scene.out ? ', out of the game' : '')
    } else if (own) {
      label = canTarget
        ? 'Target yourself'
        : scene.phase === 'target'
          ? 'You'
          : 'Your life and zones'
    } else {
      label = canTarget
        ? 'Target ' + opponentName(scene, 'opponent')
        : scene.enemy + ' life, ' + scene.rival
    }
    button.setAttribute('aria-label', label)
  }
}

export function drawControls(
  byId: ById,
  { scene, selected, team, looking, viewingBoard, layout, front, find }: Context,
) {
  const desktop = layout === 'table'
  const turnTitle =
    (layout === 'landscape' && !scene.myTurn && scene.shortTurnTitle) || scene.turnTitle
  const confirmButton = byId('confirm')
  confirmButton.toggleAttribute('data-selection-submit', scene.phase === 'select')
  const secondary = byId('decline')
  if (scene.optional) {
    confirmButton.dataset['optionalResponse'] = 'yes'
    secondary.dataset['optionalResponse'] = 'no'
  } else {
    delete confirmButton.dataset['optionalResponse']
    delete secondary.dataset['optionalResponse']
  }
  const endTurn = byId('end-turn')
  const stopping = scene.passing && (scene.phase === 'watch' || scene.phase === 'priority')
  endTurn.hidden = !stopping && (looking || scene.phase !== 'priority' || scene.freeCast.length > 0)
  endTurn.disabled = !stopping && (scene.busy || !scene.canPass)
  // Where the fight stands. The heading says it to screen readers.
  const strip = byId('fight')
  const stripHost = desktop ? byId('decision') : endTurn.parentElement
  if (stripHost && strip.parentElement !== stripHost) {
    stripHost.prepend(strip)
  }
  const choosing = scene.phase === 'attack' || scene.phase === 'block'
  strip.hidden =
    selected != null || scene.phase === 'done' || !(choosing || scene.phaseName === 'Combat')
  strip.dataset['at'] = choosing ? scene.phase : (fightStages[scene.step] ?? '')
  endTurn.textContent = stopping ? 'Stop passing' : 'Pass turn'
  confirmButton.hidden = viewingBoard || scene.readOnly || scene.phase === 'done'
  byId('mulligan').hidden = true
  secondary.hidden = true
  function alternative(label: string, enabled = !scene.busy) {
    secondary.textContent = label
    secondary.disabled = !enabled
    secondary.hidden = false
  }
  drawPlayerControls(byId, scene, selected, looking)
  for (const item of byId('stack').querySelectorAll<HTMLElement>('[data-stack-id]')) {
    const id = Number(item.dataset['stackId'])
    const chosen = scene.selected?.includes(id) ?? false
    const possible = !looking && scene.targets.includes(id)
    markTarget(item, scene, id)
    item.classList.toggle('chosen', chosen)
    item.classList.toggle('possible', possible)
    if (possible) {
      item.setAttribute('aria-pressed', String(chosen))
    } else {
      item.removeAttribute('aria-pressed')
    }
  }
  function display(
    headline: string,
    hint: string,
    label: string,
    symbol: string,
    active: boolean,
    tone: Tone = 'go',
    { caption = '', turn }: { caption?: string; turn?: string } = {},
  ) {
    // The button says what it does. The moment stays in the heading for screen
    // readers; in sight, the heading only says whose turn it is.
    byId('headline').innerHTML =
      turn == null
        ? escape(headline)
        : escape(turn) + '<span class="spoken">' + escape((turn && ', ') + headline) + '</span>'
    const shown =
      scene.notice || (!scene.canSubmit && scene.phase === 'block' && scene.instruction) || hint
    byId('hint').toggleAttribute('data-notice', !!scene.notice || shown === scene.refusal)
    byId('hint').textContent = shown
    confirmButton.toggleAttribute('data-cancel', label === 'Cancel')
    confirmButton.toggleAttribute('data-next', label === 'Next')
    confirmButton.innerHTML =
      (symbol && icon(symbol)) +
      '<span>' +
      escape(label) +
      (caption && '<small aria-hidden="true">' + escape(caption) + '</small>') +
      '</span>'
    if (caption) {
      confirmButton.setAttribute('aria-description', caption)
    } else {
      confirmButton.removeAttribute('aria-description')
    }
    confirmButton.disabled = !active || (!looking && scene.busy)
    confirmButton.dataset['tone'] = tone
  }

  function turnControls() {
    const draw = byId('mulligan')
    draw.hidden = scene.readOnly || scene.phase !== 'mulligan' || viewingBoard
    draw.disabled = !scene.canMulligan || scene.busy
    const count = scene.selected.length + ' of ' + scene.required + ' selected'
    if (viewingBoard) {
      byId('headline').textContent = scene.phase === 'bottom' ? 'Choose cards' : 'Opening hand'
      byId('hint').textContent = scene.phase === 'bottom' ? count : 'No decision made yet.'
      byId('return-prompt').textContent =
        scene.phase === 'bottom' ? 'Return to choice' : 'Return to hand'
    } else if (scene.phase === 'mulligan') {
      if (scene.readOnly) {
        display('Opening hand', '', '', 'right', false)
        return
      }
      const keep = scene.opening?.bottomOnKeep
      const taken = scene.mulligans
      const summary = taken
        ? 'You have taken ' + taken + ' mulligan' + (taken === 1 ? '' : 's') + '. '
        : ''
      const hint = scene.opening?.freeRedraw
        ? 'Your next mulligan is free.'
        : keep == null
          ? scene.opening?.result
          : keep
            ? 'Put ' + keep + (keep === 1 ? ' card' : ' cards') + ' on the bottom if you keep.'
            : 'Keep all seven or mulligan to six.'
      draw.textContent = 'Mulligan'
      display(
        'Keep this hand?',
        [...scene.reveals, summary + (hint ?? '')].join(' '),
        'Keep hand',
        'right',
        scene.canMulligan,
      )
    } else if (scene.phase === 'bottom') {
      const title =
        'Put ' + scene.required + ' ' + (scene.required === 1 ? 'card' : 'cards') + ' on the bottom'
      display(
        front ? title : 'Put ' + scene.required + ' back',
        count,
        'Confirm',
        'check',
        scene.canSubmit,
      )
    } else if (scene.phase === 'target') {
      const player = scene.targetPrompt?.candidates.some((c) => c.isPlayer)
      const spell = scene.stack.some((s) => scene.targets.includes(s.id))
      const hint = scene.targetProgress
        ? scene.targetProgress
        : player
          ? scene.targets.length
            ? 'Tap a card or a life total.'
            : 'Tap a life total.'
          : spell
            ? 'Tap a spell on the stack.'
            : 'Tap a highlighted card.'
      if (scene.canSubmit && scene.canCancel) {
        alternative('Cancel')
      }
      if (scene.canSubmit || !scene.canCancel) {
        const count = scene.targetPrompt?.targetGroups?.reduce(
          (sum, group) => sum + group.selected,
          0,
        )
        const confirm = scene.targetsNone
          ? 'Choose none'
          : count
            ? 'Confirm (' + count + ')'
            : 'Confirm'
        display(scene.source || 'Choose target', hint, confirm, 'check', scene.canSubmit)
      } else {
        display(scene.source || 'Choose target', hint, 'Cancel', 'x', true, 'plain')
      }
    } else if (scene.phase === 'damage') {
      display(
        'Assign damage',
        'Adjust the damage to each blocker.',
        'Assign damage',
        'check',
        scene.canSubmit,
      )
    } else if (scene.phase === 'select') {
      if (scene.canCancel) {
        alternative('Cancel')
      }
      display(
        scene.paymentHint || scene.selectionHeading || 'Choose cards',
        [scene.source, scene.message].filter(Boolean).join(' · '),
        (!scene.selected.length && scene.declineSelection) ||
          scene.selectionOutcome ||
          (scene.payingCost
            ? 'Pay cost'
            : scene.selected.length
              ? 'Confirm (' + scene.selected.length + ')'
              : 'Confirm'),
        'check',
        scene.canSubmit,
      )
    } else if (scene.optional) {
      const { title, detail, accept, decline: label } = scene.optional
      alternative(label)
      display(title, detail, accept, 'check', scene.canSubmit)
    } else if (scene.phase === 'attack') {
      if (selected != null) {
        display(
          'Attack with ' +
            (team?.length ??
              (find(selected).pile > 1 ? find(selected).pile + ' tokens' : find(selected).name)),
          'Choose a highlighted defender.',
          'Cancel',
          'x',
          true,
          'plain',
        )
        return
      }
      const n = scene.attacking.length
      if (n) {
        alternative('Cancel attacks')
      } else if (scene.canAttackAll) {
        alternative('All attack')
      }
      display(
        'Declare attackers',
        [scene.refusal, scene.attackCost && `Attack cost: ${scene.attackCost}`]
          .filter(Boolean)
          .join(' · '),
        n ? 'Attack with ' + n : 'No attacks',
        '',
        scene.canSubmit,
        n ? 'fight' : 'let',
        // Blocks follow only because a creature attacks, so no message names them yet.
        { caption: n && directions[scene.next ?? ''] ? 'To blockers' : '', turn: '' },
      )
    } else if (scene.phase === 'watch') {
      // Compact layouts have no phase track. Keep the turn in the heading there.
      display(scene.turnTitle, '', '', '', false, 'plain', {
        turn: desktop ? '' : turnTitle === scene.turnTitle ? undefined : turnTitle,
      })
      // Keep the compact footer's last action slot so adjacent targets stay put.
      confirmButton.hidden = desktop || scene.readOnly
    } else if (scene.phase === 'done') {
      display('Game over', '', 'Result', 'check', false)
    } else if (scene.freeCast.length) {
      const offer = freeCastOffer(scene.freeCast.map((o) => o.action.cardName))
      if (!scene.passing && offer.single) {
        alternative(offer.decline, scene.canPass && !scene.busy)
      }
      display(
        offer.title,
        offer.detail,
        offer.single ? offer.accept : offer.decline,
        offer.single ? 'check' : 'right',
        offer.single || (scene.canPass && !scene.passing),
        offer.single ? 'go' : 'plain',
      )
    } else {
      if (scene.stack.length > 1 && !scene.passing) {
        alternative('Resolve all', scene.canPass && !scene.busy)
      }
      const { title, label, caption, tone } = priorityCopy(scene)
      display(title, '', label, '', scene.canPass && !scene.passing, tone, {
        caption,
        turn: desktop || scene.myTurn ? '' : turnTitle,
      })
    }
  }

  const assigned = new Set(scene.pairs.map(([from]) => from))
  const n = assigned.size
  const reach = !desktop
  if (scene.phase === 'choice') {
    byId('headline').textContent = scene.source || 'Choose'
    byId('hint').textContent = ''
    confirmButton.disabled = true
    return
  }
  if (looking) {
    display('Inspect a card', 'Tap any card to read it.', 'Cancel', 'x', true, 'plain')
  } else if (scene.phase !== 'block') {
    turnControls()
  } else if (selected != null) {
    display(find(selected!).name, blockHint(scene, selected, reach), 'Cancel', 'x', true, 'plain')
  } else {
    if (n) {
      alternative('Cancel blocks')
    }
    display(
      'Declare blockers',
      blockEditHint(scene, assigned),
      n ? 'Block with ' + n : 'No blocks',
      '',
      scene.canSubmit,
      n ? 'fight' : 'let',
      { caption: directions[scene.next ?? ''], turn: desktop ? '' : turnTitle },
    )
  }
}

const fightStages: Record<string, string> = {
  DeclareAttack: 'attack',
  DeclareBlock: 'block',
  FirstStrikeDamage: 'damage',
  CombatDamage: 'damage',
}

/** What the button does: go on, send creatures into a fight, let a chance go, or none of these. */
type Tone = 'go' | 'fight' | 'let' | 'plain'

// Where a pass leads when nobody acts: the engine's own next step. The draw and
// cleanup steps have no words here, so nothing is named before them. Only
// "To blockers", while attackers are chosen, runs ahead of the engine.
const directions: Record<string, string> = {
  Main1: 'To main phase',
  BeginCombat: 'To combat',
  DeclareAttack: 'To attackers',
  DeclareBlock: 'To blockers',
  FirstStrikeDamage: 'To damage',
  CombatDamage: 'To damage',
  EndCombat: 'To end of combat',
  Main2: 'To main phase',
  End: 'To end step',
}
const moments: Record<string, string> = {
  BeginCombat: 'beginning of combat',
  DeclareAttack: 'combat, after attacks',
  DeclareBlock: 'combat, before damage',
  FirstStrikeDamage: 'combat, after first strike',
  CombatDamage: 'combat, after damage',
  EndCombat: 'end of combat',
  Upkeep: 'upkeep',
  Draw: 'draw step',
  End: 'end step',
  Cleanup: 'cleanup step',
}

/**
 * The button and heading for a priority window. A priority window is the
 * player's own decision on either turn: the game waits until they act or pass.
 */
export function priorityCopy(
  scene: Pick<Scene, 'stack' | 'step' | 'next' | 'phaseName' | 'myTurn'>,
): { title: string; label: string; caption: string; tone: Tone } {
  if (scene.stack.length) {
    return { title: 'Your response', label: 'Resolve', caption: '', tone: 'go' }
  }
  const title =
    (scene.myTurn ? 'Your ' : 'Your priority, ') +
    (moments[scene.step] ?? (scene.phaseName === 'Main2' ? 'second main phase' : 'main phase'))
  const next = scene.next ?? ''
  const caption = directions[next] ?? ''
  if (!scene.myTurn) {
    return { title, label: 'Pass', caption, tone: 'let' }
  }
  if (next === 'End' || next === 'Cleanup') {
    return { title, label: 'End turn', caption: '', tone: 'go' }
  }
  return {
    title,
    label: caption ? 'Next' : 'Pass',
    caption,
    tone: caption === directions['CombatDamage'] ? 'fight' : 'go',
  }
}

export function openingControls(byId: ById, body: HTMLElement, mode: 'off' | 'front' | 'board') {
  const promptLayer = byId('prompt')
  const game = byId('game')
  const modal = mode === 'front'
  body.dataset['deal'] = mode
  for (const el of [game.querySelector<HTMLElement>(':scope > header')!, byId('table')]) {
    el.inert = modal
  }
  byId('under-hand').hidden = !modal
  byId('view-board').hidden = !modal
  byId('return-prompt').hidden = mode !== 'board'
  byId('confirm').hidden = mode === 'board'
  byId('dismiss').textContent = modal ? 'Back to hand' : 'Return to table'
  if (modal) {
    promptLayer.setAttribute('role', 'dialog')
    promptLayer.setAttribute('aria-modal', 'true')
    promptLayer.setAttribute('aria-labelledby', 'headline')
    promptLayer.setAttribute('aria-describedby', 'hint')
    byId('headline').tabIndex = -1
  } else {
    for (const name of ['role', 'aria-modal', 'aria-labelledby', 'aria-describedby']) {
      promptLayer.removeAttribute(name)
    }
  }
}

export function arrangeFooter(byId: ById, body: HTMLElement, scene: Scene, layout: BoardLayout) {
  // Automatic steps have no controls of their own. Keep the last decision's
  // geometry until we know which controls the next decision actually needs.
  const compact =
    !scene.notice &&
    layout === 'reach' &&
    (scene.phase === 'watch'
      ? body.dataset['footer'] === 'compact'
      : scene.phase === 'priority' && !scene.stack.length)
  body.dataset['footer'] = compact ? 'compact' : 'full'
  const player = byId('player')
  const zones = byId('own-zones')
  const look = byId('look')
  const inRail = layout === 'table' && body.dataset['deal'] !== 'front'
  const normalHost = compact ? 'decision' : inRail ? 'pod-seat' : 'near'
  const host = byId(
    layout === 'landscape' && body.dataset['deal'] !== 'front' ? 'near-hud' : normalHost,
  )
  if (player.parentElement !== host) {
    host.prepend(player)
    host.append(zones, look)
  }
}
