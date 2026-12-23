import { markTarget } from './pieces'
import { blockHint } from './block-tap'
import { type ById, escape, icon } from './dom'
import { opponentName, seatName, type Scene } from './projection'
import type { Card } from './cards'
import { freeCastOffer } from './free-cast'
import { mayAttack } from './attack-hint'
type Context = {
  scene: Scene
  team?: number[] | undefined
  selected: number | null
  looking: boolean
  viewingBoard: boolean
  layout: string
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
  const confirmButton = byId('confirm')
  const secondary = byId('decline')
  if (scene.optional) {
    confirmButton.dataset['optionalResponse'] = 'yes'
    secondary.dataset['optionalResponse'] = 'no'
  } else {
    delete confirmButton.dataset['optionalResponse']
    delete secondary.dataset['optionalResponse']
  }
  const endTurn = byId('end-turn')
  endTurn.hidden =
    looking ||
    scene.phase !== 'priority' ||
    !scene.stack.length ||
    scene.passing ||
    scene.freeCast.length > 0
  endTurn.disabled = scene.busy || !scene.canPass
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
    subtle = false,
  ) {
    byId('headline').textContent = headline
    const shown =
      scene.notice || (!scene.canSubmit && scene.phase === 'block' && scene.instruction) || hint
    byId('hint').toggleAttribute('data-notice', !!scene.notice || shown === scene.refusal)
    byId('hint').textContent = shown
    confirmButton.innerHTML = icon(symbol) + escape(label)
    confirmButton.disabled = !active || (!looking && scene.busy)
    confirmButton.classList.toggle('subtle', subtle)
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
      display('Keep this hand?', summary + (hint ?? ''), 'Keep hand', 'right', scene.canMulligan)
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
        display(scene.source || 'Choose target', hint, 'Cancel', 'x', true, true)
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
        scene.paymentHint
          ? 'Pay cost'
          : scene.step === 'Cleanup'
            ? 'Discard'
            : scene.source || 'Choose cards',
        scene.paymentHint ?? scene.message,
        scene.payingCost
          ? 'Pay cost'
          : scene.selected.length
            ? 'Confirm (' + scene.selected.length + ')'
            : scene.declineSelection || 'Confirm',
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
          true,
        )
        return
      }
      const n = scene.attacking.length
      if (n) {
        alternative('Cancel attacks')
      } else if (scene.canAttackAll) {
        alternative('Select all')
      }
      display(
        'Declare attackers',
        scene.refusal
          ? scene.refusal
          : reach
            ? n
              ? 'Tap to remove.'
              : 'Tap to select.'
            : n
              ? 'Select again to remove an attacker.'
              : 'Choose attackers, then confirm.',
        n ? 'Attack with ' + n : 'No attacks',
        'right',
        scene.canSubmit,
        !n,
      )
    } else if (scene.phase === 'watch') {
      // A pass can cross several empty steps in a single paint. Keep its
      // caption and footprint while locking input. Show a change of seat once.
      const held = byId('headline').dataset['passing']
      if (held === String(scene.turn)) {
        confirmButton.disabled = true
        return
      }
      display(
        scene.myTurn ? 'Your turn' : scene.rival + '’s turn',
        '',
        'Pass',
        'right',
        false,
        true,
      )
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
        !offer.single,
      )
    } else {
      const casting = scene.stack.length > 0
      if (!scene.passing) {
        alternative(casting ? 'Resolve all' : 'Pass turn', scene.canPass && !scene.busy)
      }
      const { title, hint, toCombat } = priorityCopy(scene)
      display(
        title,
        hint,
        casting ? 'Resolve' : toCombat ? 'To combat' : 'Pass',
        'right',
        scene.canPass && !scene.passing,
        scene.playable.length > 0,
      )
    }
  }

  const n = new Set(scene.pairs.map(([from]) => from)).size
  const reach = layout === 'reach'
  if (scene.passing && (scene.phase === 'watch' || scene.phase === 'priority')) {
    alternative('Stop passing', true)
  }
  const heading = byId('headline')
  // Hold the caption only on the player's own turn: after a pass on the
  // opponent's turn the game waits for them, and the heading must say so.
  if (scene.phase === 'priority' && !scene.stack.length && !looking && scene.myTurn) {
    heading.dataset['passing'] = String(scene.turn)
  } else if (scene.phase !== 'watch') {
    delete heading.dataset['passing']
  }
  if (scene.phase === 'choice') {
    byId('headline').textContent = scene.source || 'Choose'
    byId('hint').textContent = ''
    confirmButton.disabled = true
    return
  }
  if (looking) {
    display('Inspect a card', 'Tap any card to read it.', 'Cancel', 'x', true, true)
  } else if (scene.phase !== 'block') {
    turnControls()
  } else if (selected != null) {
    display(find(selected!).name, blockHint(scene, selected, reach), 'Cancel', 'x', true, true)
  } else if (n) {
    display(
      n + (n === 1 ? ' blocker' : ' blockers'),
      blockHint(scene, null, reach),
      'Confirm',
      'block',
      scene.canSubmit,
    )
  } else {
    display(
      'Declare blockers',
      reach ? 'Tap yours for a row of attackers.' : 'Tap yours, then theirs. Or drag.',
      'No blocks',
      'right',
      scene.canSubmit,
      true,
    )
  }
}

const combatTitles: Record<string, string> = {
  BeginCombat: 'Begin combat',
  DeclareAttack: 'After attacks',
  DeclareBlock: 'Before damage',
  FirstStrikeDamage: 'After first strike',
  CombatDamage: 'After damage',
  EndCombat: 'End combat',
}
const opponentMoments: Record<string, string> = {
  Upkeep: 'upkeep',
  Draw: 'draw step',
  BeginCombat: 'beginning of combat',
  DeclareAttack: 'combat, after attacks',
  DeclareBlock: 'combat, before damage',
  FirstStrikeDamage: 'combat, after first strike',
  CombatDamage: 'combat, after damage',
  EndCombat: 'end of combat',
  End: 'end step',
  Cleanup: 'cleanup step',
}

/**
 * Heading and hint for a priority window. A priority window is the player's
 * own decision on either turn: the game waits until they act or pass.
 */
export function priorityCopy(
  scene: Pick<Scene, 'stack' | 'step' | 'phaseName' | 'myTurn' | 'rival' | 'playable'> &
    Parameters<typeof mayAttack>[0],
) {
  const playable = scene.playable.length > 0
  if (scene.stack.length) {
    return {
      toCombat: false,
      title: 'Your response',
      hint:
        (scene.myTurn ? 'Your turn' : scene.rival + '’s turn') +
        (playable ? ' · Respond or resolve.' : ' · Resolve the top of the stack.'),
    }
  }
  if (!scene.myTurn) {
    const moment =
      opponentMoments[scene.step] ??
      (scene.phaseName === 'Main2' ? 'second main phase' : 'main phase')
    return {
      toCombat: false,
      title: 'Your priority',
      hint:
        scene.rival +
        '’s ' +
        moment +
        '. ' +
        (playable ? 'Play a card, or pass to let them continue.' : 'Pass to let them continue.'),
    }
  }
  // Only the first main phase leads straight to combat. The engine decides
  // who can attack once it asks; this only names the step that comes next.
  const toCombat = scene.blockers.some((c) => mayAttack(scene, c))
  return {
    toCombat,
    title:
      (scene.phaseName === 'Combat' && (combatTitles[scene.step] ?? 'Combat')) ||
      { Upkeep: 'Your upkeep', Draw: 'Your draw step', End: 'Your end step' }[scene.step] ||
      { Main1: 'Your main phase', Main2: 'Second main phase' }[scene.phaseName] ||
      'Your turn',
    hint:
      (playable ? 'Tap or drag a highlighted card to play.' : 'No cards to play.') +
      (toCombat ? ' Go to combat to attack.' : ''),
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

export function arrangeFooter(byId: ById, body: HTMLElement, scene: Scene, wide: boolean) {
  // Automatic steps have no controls of their own. Keep the last decision's
  // geometry until we know which controls the next decision actually needs.
  const compact =
    !scene.notice &&
    !wide &&
    (scene.phase === 'watch'
      ? body.dataset['footer'] === 'compact'
      : scene.phase === 'priority' && !scene.stack.length)
  body.dataset['footer'] = compact ? 'compact' : 'full'
  const player = byId('player')
  const zones = byId('own-zones')
  const look = byId('look')
  const pod = wide && scene.seats.length && body.dataset['deal'] !== 'front'
  const host = byId(compact ? 'decision' : pod ? 'pod-seat' : 'near')
  if (player.parentElement !== host) {
    host.prepend(player)
    host.append(zones, look)
  }
}
