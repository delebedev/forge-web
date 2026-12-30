import { currentFace, printedFace } from '@shared/cards/card-faces'
import {
  actionCardIds,
  attachedPermanent,
  attachmentsOf,
  isCreature,
  lanesOf,
  manaOffersOf,
  supportKindsOf,
  type Pile,
  pilesOf,
  promptCandidateIds,
} from '@features/match/board/board-derive'
import { ActionType, GameObjectType } from '@engine/generated/gre'
import { sharedAttackChoices } from './turns'
import type { TableBoard } from './session'
import type { CardView, ExileLink, LegalAction } from '@engine/state/gre-view-types'
import { cardBodyFromView } from '@shared/cards/ComposedCardBody'
import { cardRulesPresentation } from '@shared/cards/card-rules'
import { objectIdentityLabel } from '@features/match/prompts/ChoiceLabel'
import { artCropUrl } from '@shared/cards/scryfall'

// A caption quotes the attached card, never a rules verdict. The worker
// exposes the link and printed text, not the continuous-effect layer.
type Modifier = {
  imageUrl?: string
  source: number
  name: string
  mine: boolean
  controller: number
  text: string
  warning: boolean
  /** The permanent holds this card in exile. It is not attached. */
  held?: boolean
}
function modifier(c: CardView, viewer: number): Modifier {
  const lines =
    c.faceDown || c.phasedOut
      ? []
      : (c.rulesText ?? '')
          .split(/\r?\n/)
          .map((s) => s.trim())
          .filter((s) => /^(?:Enchanted|Equipped|Fortified) /i.test(s))
  return {
    imageUrl: c.faceDown ? undefined : c.artwork?.imageUrl,
    source: c.instanceId,
    mine: c.controllerSeatId === viewer,
    controller: c.controllerSeatId,
    name: c.faceDown ? 'Face-down card' : c.name,
    text: lines.join(' '),
    warning: lines.some((s) =>
      /\b(?:(?:can['’]t|cannot) (?:attack|block|activate|untap)|doesn['’]t untap)\b/i.test(s),
    ),
  }
}

export function exileLabel(link: ExileLink) {
  const kind =
    link.kind === 'linked'
      ? link.temporary
        ? 'Temporary exile'
        : 'Linked'
      : link.kind === 'prepared'
        ? 'Prepared spell'
        : 'Play permission'
  return link.name ? kind + ' · ' + link.name : kind
}

export function card(c: CardView) {
  const stats = /^(-?\d+)\/(-?\d+)$/.exec(c.powerToughness)
  const rules = c.faceDown ? undefined : cardRulesPresentation(c)
  const face = cardBodyFromView(c, rules)
  return {
    view: c,
    id: c.instanceId,
    zone: '',
    zoneType: undefined as number | undefined,
    controller: c.controllerSeatId,
    tax: c.commanderTax ?? 0,
    name: face.name,
    text: rules?.rulesText ?? '',
    type: c.faceDown ? '' : c.typeLine,
    help: c.faceDown ? undefined : c.mechanicHelp,
    keywords: c.faceDown ? [] : (c.keywords ?? []),
    granted: c.grantedKeywords ?? [],
    doors: c.faceDown ? [] : (c.roomDoors ?? []),
    identity: c.faceDown ? '' : objectIdentityLabel(c),
    links: c.exileLinks ?? [],
    restrictions: c.faceDown
      ? []
      : [
          ...(c.combatRestrictions ?? []),
          ...(c.limitedAbilities ?? []).map((a) => a.text + ' · ' + a.usesRemaining + ' remaining'),
          c.loyaltyActivationsRemaining != null
            ? c.loyaltyActivationsRemaining +
              (c.loyaltyActivationsRemaining === 1 ? ' use left' : ' uses left')
            : '',
          c.classLevel ? 'Level ' + c.classLevel : '',
          c.commander ? 'Commander' : '',
          c.ringBearer ? 'Ring-bearer' : '',
          c.solved ? 'Solved' : '',
          c.prepared ? ['Prepared', c.prepared.spell].filter(Boolean).join(' · ') : '',
        ].filter(Boolean),
    face,
    value:
      face.layout === 'planeswalker'
        ? face.loyalty
        : face.layout === 'battle'
          ? face.defense
          : undefined,
    siege: face.layout === 'battle' && /\bSiege\b/i.test(c.typeLine),
    attackTarget: c.attackTargetName,
    attackTargetId: c.attackTargetId,
    attachedTo: attachedPermanent(c),
    heldBy: undefined as number | undefined,
    /** Cards drawn under this one: those it holds in exile, then what is attached to it. */
    attachments: [] as number[],
    modifiers: [] as Modifier[],
    phasedOut: c.phasedOut,
    art: c.faceDown || !c.artwork ? '' : artCropUrl(c.artwork.imageUrl),
    tapped: c.tapped,
    sick: false,
    flying: false,
    pile: 1,
    attacking: c.attacking,
    damage: c.damage,
    counters: c.counters,
    ...(stats && { power: Number(stats[1]), toughness: Number(stats[2]) }),
  }
}
export type Card = ReturnType<typeof card> & {
  payment?: number[]
  offeredCost?: string
  pileIds?: number[]
  held?: Card[]
  outsideActions?: LegalAction[]
  outsideOffer?: { cast: boolean; name: string; label: string; cost: string }
}

/** The engine's single price for casting this card. It includes commander tax. */
const castPrice = (card: Card) =>
  (card.outsideOffer?.cast && card.outsideOffer.cost) ||
  card.offeredCost ||
  card.view.inactiveCastCost

/** That price, when it differs from the printed one. */
export function changedCost(card: Card) {
  const price = card.offeredCost || card.view.inactiveCastCost
  return price === card.view.manaCost ? undefined : price
}

/** The tax a commander's face cannot show in its price, because there is no single price now. */
export const unpricedTax = (card: Card) => (castPrice(card) ? 0 : card.tax)

// A single outside action fires directly. Show its face before applying its price.
// Keep both choices when the player can still select the linked spell.
function playableFace({ face, outsideActions, view }: Card) {
  if (!outsideActions || view.faceDown) {
    return face
  }
  const linked = outsideActions.some(
    ({ actionType: type }) =>
      type === ActionType.CastAdventure ||
      type === ActionType.CastOmen ||
      type === ActionType.CastMdfc ||
      type === ActionType.PlayMdfc,
  )
  if (!linked) {
    return currentFace(face)
  }
  const part =
    face.layout === 'two-faced'
      ? face.reverseFace
      : face.layout === 'split'
        ? face.faces[1]
        : undefined
  return outsideActions.length === 1 && part ? printedFace(face, part) : face
}

/** Only the playable face uses the offer. Inspection keeps the printed cost. */
export function handFace(card: Card) {
  const face = playableFace(card)
  const manaCost = castPrice(card) || face.manaCost
  const name = (card.view.faceDown && card.outsideOffer?.name) || face.name
  // Offers can list the same colored pips in a different order than the printing.
  const symbols = (cost: string) =>
    cost
      .match(/\{[^}]+\}/g)
      ?.sort()
      .join('')
  const modifiedCost =
    !!manaCost && manaCost !== face.manaCost && symbols(manaCost) !== symbols(face.manaCost)
  return { ...face, name, manaCost, modifiedCost }
}

// These are the faces the viewer knows, even on the opponent's turn.
export function seatDetails(board: TableBoard, mine: boolean) {
  const top = mine ? board.libraryTop : board.opponentLibraryTop
  const dungeon = mine ? board.dungeonCard : board.opponentDungeonCard
  return {
    pool: (mine ? board.viewer : board.opponent)?.manaPool,
    markers: (mine ? board.viewer : board.opponent)?.markers ?? [],
    top: top ? [card(top)] : [],
    emblems: ((mine ? board.emblems : board.opponentEmblems) ?? []).map(card),
    progress: mine ? board.dungeon : board.opponentDungeon,
    dungeon: dungeon
      ? [
          card({
            ...dungeon,
            artwork: (mine ? board.dungeon : board.opponentDungeon)?.artwork ?? dungeon.artwork,
          }),
        ]
      : [],
    sideboard: mine ? board.sideboard.map(card) : [],
  }
}

// Keep controller lanes authoritative even for cross-controller attachments.
// Only the displayed row moves. Actions, ownership and IDs never move with it.
export function battlefield(
  board: TableBoard,
  seatNames: ReadonlyMap<number, string>,
  choices = sharedAttackChoices(board),
) {
  const attachments = attachmentsOf([...board.battlefield, ...board.opponentBattlefield])
  const solo = new Set([
    ...actionCardIds(board.legalActions),
    ...attachments.keys(),
    ...Array.from(attachments.values())
      .flat()
      .map((c) => c.instanceId),
    ...board.targetArrows.flatMap((a) => [Number(a.from), Number(a.to)]),
    ...board.stack.flatMap((entry) => entry.triggeredBy?.map((object) => object.instanceId) ?? []),
  ])
  // Always expose the exact object for a target, block, payment or assigned attack.
  // Unassigned tokens can act together only with identical attack choices.
  const offers = manaOffersOf(board.legalActions)
  const candidates = promptCandidateIds(board.prompt)
  const ungrouped = new Set([...solo, ...candidates])
  for (const id of candidates) {
    const choice = choices.get(id)
    if (choice) {
      offers.set(id, JSON.stringify([offers.get(id), choice]))
    } else {
      solo.add(id)
    }
  }
  // Preserve one pile when all copies are valid payment hints.
  for (const id of board.manaSourceHints ?? []) {
    offers.set(id, (offers.get(id) ?? '') + '/hint')
  }
  function permanent(c: CardView): Card {
    const item = card(c)
    if (c.attacking && c.attackTargetId != null) {
      item.attackTarget ??= seatNames.get(c.attackTargetId)
    }
    item.sick = !!c.hasSummoningSickness && isCreature(c)
    item.flying =
      !c.phasedOut && isCreature(c) && item.keywords.some((k) => k.toLowerCase() === 'flying')
    const under = c.exiledCards ?? []
    item.modifiers = [
      ...under.map((held) => ({
        ...modifier(held, board.viewerSeatId),
        text: '',
        warning: false,
        held: true,
      })),
      ...(attachments.get(c.instanceId)?.map((a) => modifier(a, board.viewerSeatId)) ?? []),
    ]
    item.attachments = item.modifiers.map((m) => m.source)
    return { ...item, held: under.map((held) => ({ ...card(held), heldBy: c.instanceId })) }
  }
  function membersOf(pile: Pile) {
    return pile.members.map((c, i) => ({
      ...permanent(c),
      pile: i === 0 ? pile.members.length : 0,
      pileIds:
        i === 0 && pile.members.length > 1 ? pile.members.map((m) => m.instanceId) : undefined,
    }))
  }
  function tokens(row: CardView[], supports = false) {
    const separate = new Set(supports ? ungrouped : solo)
    for (const c of row) {
      if (c.objectType !== GameObjectType.Token) {
        separate.add(c.instanceId)
      }
    }
    const piles = pilesOf(row, separate, offers)
    if (!supports) {
      return piles.flatMap(membersOf)
    }
    return supportKindsOf(piles)
      .flatMap((g) => g.piles)
      .map(({ card, members }) => ({
        ...permanent(card),
        pile: members.length,
        pileIds: members.length > 1 ? members.map((c) => c.instanceId) : undefined,
      }))
  }
  function side(cards: CardView[]) {
    const { lands, creatures, permanents } = lanesOf(cards)
    return {
      creatures: tokens(creatures),
      supports: tokens(permanents, true),
      lands: pilesOf(lands, ungrouped, offers).flatMap(membersOf),
    }
  }
  const own = side(board.battlefield),
    enemy = side(board.opponentBattlefield)
  return {
    attackers: enemy.creatures,
    blockers: own.creatures,
    ownSupports: own.supports,
    enemySupports: enemy.supports,
    ownLands: own.lands,
    enemyLands: enemy.lands,
  }
}
