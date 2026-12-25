import { optionalActionInstruction } from '@engine/runtime/prompts/optional-action'
import { mulliganCost, mulliganInstruction } from '@engine/runtime/prompts/mulligan'
import { attackersInstruction } from '@engine/runtime/prompts/attackers'
import { numericInstruction } from '@engine/runtime/prompts/numeric'
import { selectionInstruction } from '@engine/runtime/prompts/selection'
import { castingInstruction } from '@engine/runtime/prompts/casting'
import { UNPAYABLE_MANA_CHOICE_NOTICE } from '@engine/runtime/action-notice'
import { replacementInstruction } from '@engine/runtime/prompts/replacement'
import { targetingInstruction } from '@engine/runtime/prompts/targeting'
import type { BoardSnapshot } from '@engine/runtime/snapshot'
import { applyGsm, EMPTY_GAME_STATE } from '@engine/state/gre-accumulator'
import { buildBoardProjection } from '@engine/state/gre-projection'
import { seatMarkers } from '@engine/state/seat-state'
import {
  AnnotationType,
  CastingTimeOptionType,
  ManaColor,
  MulliganType,
} from '@engine/generated/gre'
import type { PromptView } from '@engine/state/gre-prompt-types'
import type { CardMeta, CastingOptionCandidate } from '@engine/state/gre-view-types'
import { grantedKeywordRow } from '@engine/testing/granted-keyword-row'
import {
  ActionType,
  GameObjectType,
  GameStateType,
  Visibility,
  ZoneType,
  type AnnotationInfo,
} from '@engine/generated/gre'
import { createFixture } from './fixture-builder'

const ART = {
  llanowarElves:
    'https://cards.scryfall.io/normal/front/6/a/6a0b230b-d391-4998-a3f7-7b158a0ec2cd.jpg',
  questingBeast:
    'https://cards.scryfall.io/normal/front/e/4/e41cf82d-3213-47ce-a015-6e51a8b07e4f.jpg',
  wallOfOmens:
    'https://cards.scryfall.io/normal/front/3/d/3d134bb2-17ec-4e65-976e-f06fa983f3fb.jpg',
  thalia: 'https://cards.scryfall.io/normal/front/c/9/c9f8b8fb-1cd8-450e-a1fe-892e7a323479.jpg',
  lightningBolt:
    'https://cards.scryfall.io/normal/front/7/6/7673784e-db4b-43a1-8d55-1bb9fc1e284f.jpg',
  giantGrowth:
    'https://cards.scryfall.io/normal/front/f/d/fd1f95bf-48ea-455a-8a6c-0249b11c8900.jpg',
  beastWithin:
    'https://cards.scryfall.io/normal/front/4/0/400b43aa-c1d2-4435-b863-061f43889422.jpg',
  opt: 'https://cards.scryfall.io/normal/front/b/b/bbc99a51-1501-4525-a3cc-f48249b64bed.jpg',
  treasure: 'https://cards.scryfall.io/normal/back/2/1/21f5880d-6272-4ba8-bdf8-f9a7e54a3336.jpg',
  pacifism: 'https://cards.scryfall.io/normal/front/4/3/433eed50-81af-4a59-b624-57b6f5f1bb0f.jpg',
  restoration:
    'https://cards.scryfall.io/normal/front/a/1/a11a33ae-e7fa-4bd4-8cd8-3a3239a29bcc.jpg?1783923920',
} as const

export function midgameBoard(): BoardSnapshot {
  const { action, board, card, land } = createFixture(100)
  const questingBeast = card('Questing Beast', {
    pt: '4/4',
    mana: '{2}{G}{G}',
    type: 'Creature — Beast',
    keywords: ['Vigilance', 'Deathtouch', 'Haste'],
    mechanicHelp: [
      {
        keyword: 'Vigilance',
        title: 'Vigilance',
        description: "Attacking doesn't cause this creature to tap.",
      },
      {
        keyword: 'Deathtouch',
        title: 'Deathtouch',
        description: 'Any amount of damage this deals to a creature is enough to destroy it.',
      },
      {
        keyword: 'Haste',
        title: 'Haste',
        description: 'This creature can attack and tap as soon as it comes under your control.',
      },
    ],
    rules:
      "Vigilance, deathtouch, haste\nQuesting Beast can't be blocked by creatures with power 2 or less.\nCombat damage that would be dealt by creatures you control can't be prevented.\nWhenever Questing Beast deals combat damage to an opponent, it deals that much damage to target planeswalker that player controls.",
    art: ART.questingBeast,
  })
  const optOnStack = card('Opt', {
    mana: '{U}',
    type: 'Instant',
    rules: 'Scry 1.\nDraw a card.',
    owner: 'opponent',
    art: ART.opt,
  })
  const bolt = card('Lightning Bolt', {
    mana: '{R}',
    type: 'Instant',
    rules: 'Lightning Bolt deals 3 damage to any target.',
    playable: true,
    art: ART.lightningBolt,
  })
  const forest = land('Forest', { playable: true })
  const snapshot = board({
    turnNumber: 6,
    life: [17, 14],
    battlefield: [
      land('Forest', { tapped: true }),
      land('Forest'),
      land('Forest'),
      land('Mountain', { tapped: true }),
      card('Llanowar Elves', {
        pt: '1/1',
        mana: '{G}',
        type: 'Creature — Elf Druid',
        activatable: true,
        art: ART.llanowarElves,
      }),
      questingBeast,
      card('Treasure', { type: 'Artifact — Treasure', art: ART.treasure }),
    ],
    opponentBattlefield: [
      land('Island', { tapped: true, owner: 'opponent' }),
      land('Plains', { owner: 'opponent' }),
      card('Wall of Omens', {
        pt: '0/4',
        mana: '{1}{W}',
        type: 'Creature — Wall',
        keywords: ['Defender'],
        owner: 'opponent',
        art: ART.wallOfOmens,
      }),
      card('Thalia, Guardian of Thraben', {
        pt: '2/1',
        mana: '{1}{W}',
        type: 'Legendary Creature — Human Soldier',
        owner: 'opponent',
        art: ART.thalia,
      }),
    ],
    hand: [
      bolt,
      card('Giant Growth', {
        mana: '{G}',
        type: 'Instant',
        rules: 'Target creature gets +3/+3 until end of turn.',
        playable: true,
        art: ART.giantGrowth,
      }),
      card('Beast Within', {
        mana: '{2}{G}',
        type: 'Instant',
        rules: 'Destroy target permanent. Its controller creates a 3/3 green Beast creature token.',
        art: ART.beastWithin,
      }),
      card('Llanowar Elves', {
        pt: '1/1',
        mana: '{G}',
        type: 'Creature — Elf Druid',
        rules: '{T}: Add {G}.',
        playable: true,
        art: ART.llanowarElves,
      }),
      card('The Restoration of Eiganjo', {
        mana: '{2}{W}',
        type: 'Enchantment — Saga',
        rules:
          '(As this Saga enters and after your draw step, add a lore counter.)\nI — Search your library for a basic Plains card, reveal it, put it into your hand, then shuffle.\nII — You may discard a card. When you do, return target permanent card with mana value 2 or less from your graveyard to the battlefield tapped.\nIII — Exile this Saga, then return it to the battlefield transformed under your control.',
        art: ART.restoration,
      }),
      forest,
    ],
    stack: [optOnStack],
    targetArrows: [
      {
        id: 'midgame-target',
        kind: 'targetSpec',
        from: String(optOnStack.instanceId),
        to: String(questingBeast.instanceId),
      },
    ],
    graveyard: [card('Giant Growth', { mana: '{G}', art: ART.giantGrowth }), land('Mountain')],
    opponentGraveyard: [card('Opt', { mana: '{U}', owner: 'opponent', art: ART.opt })],
    legalActions: [
      action('Cast Lightning Bolt', { card: bolt }),
      action('Play Forest', { card: forest }),
    ],
  })
  snapshot.viewer = { ...snapshot.viewer, markers: playerCounters(1, [[35, 3]]) }
  snapshot.opponent = { ...snapshot.opponent!, markers: playerCounters(2, [[3, 2]]) }
  return snapshot
}

/**
 * Midgame with support permanents that entered mixed: tokens, enchantments, artifacts and
 * planeswalkers. Identical Treasures and Clues pile, and the player is told to tap the Treasures
 * and the Mind Stone, so counts and "Tap for mana" tags sit inside the kind columns.
 */
export function mixedSupportBoard(): BoardSnapshot {
  const fixture = createFixture(9300)
  const base = midgameBoard()
  const token = (name: string, owner?: 'opponent') => ({
    ...fixture.card(name, { type: `Token Artifact — ${name}`, owner }),
    objectType: GameObjectType.Token,
  })
  const kept = (cards: BoardSnapshot['battlefield']) =>
    cards.filter((card) => !/\b(artifact|enchantment)\b/i.test(card.typeLine ?? ''))
  const treasures = [token('Treasure'), token('Treasure'), token('Treasure')]
  const mindStone = fixture.card('Mind Stone', { type: 'Artifact', mana: '{2}' })
  return {
    ...base,
    battlefield: [
      ...kept(base.battlefield),
      treasures[0]!,
      fixture.card('Ghostly Prison', { type: 'Enchantment', mana: '{2}{W}' }),
      token('Clue'),
      treasures[1]!,
      token('Clue'),
      treasures[2]!,
      fixture.card('Liliana of the Veil', {
        type: 'Legendary Planeswalker — Liliana',
        mana: '{1}{B}{B}',
      }),
      mindStone,
      token('Food'),
      fixture.card('Oath of Nissa', { type: 'Legendary Enchantment', mana: '{G}' }),
    ],
    opponentBattlefield: [
      ...kept(base.opponentBattlefield),
      token('Treasure', 'opponent'),
      fixture.card('Smothering Tithe', { type: 'Enchantment', mana: '{3}{W}', owner: 'opponent' }),
      fixture.card('Teferi, Hero of Dominaria', {
        type: 'Legendary Planeswalker — Teferi',
        mana: '{3}{W}{U}',
        owner: 'opponent',
      }),
    ],
    manaSourceHints: [...treasures, mindStone].map((source) => source.instanceId),
    targetArrows: [],
  }
}

export type CrowdedVariant = 'hand and stack' | 'dense support'

export function crowdedBoard(variant: CrowdedVariant = 'hand and stack'): BoardSnapshot {
  const fixture = createFixture(1000)
  const base = midgameBoard()
  base.viewer = {
    ...base.viewer,
    markers: playerCounters(1, [
      [3, 8],
      [35, 1200],
      [175, 2400],
    ]),
  }
  const beast = base.battlefield.find((candidate) => candidate.name === 'Questing Beast')!
  const wall = base.opponentBattlefield.find((candidate) => candidate.name === 'Wall of Omens')!
  if (variant === 'dense support') {
    const support = (owner?: 'opponent') => [
      fixture.land('Forest', { owner }),
      fixture.land('Island', { owner }),
      fixture.land('Plains', { owner }),
      fixture.land('Mountain', { owner }),
      fixture.card('Treasure', { type: 'Artifact — Treasure', owner }),
      fixture.card('Clue', { type: 'Artifact — Clue', owner }),
      fixture.card('Food', { type: 'Artifact — Food', owner }),
      fixture.card('Map', { type: 'Artifact — Map', owner }),
      fixture.card('Powerstone', { type: 'Artifact — Powerstone', owner }),
    ]
    return {
      ...base,
      battlefield: support(),
      opponentBattlefield: support('opponent'),
      targetArrows: [],
    }
  }
  return {
    ...base,
    hand: [
      ...base.hand,
      ...base.hand.map((card, index) => ({ ...card, instanceId: 1100 + index })),
    ],
    battlefield: [
      ...base.battlefield,
      ...Array.from({ length: 6 }, (_, index) => ({ ...beast, instanceId: 1200 + index })),
    ],
    opponentBattlefield: [
      ...base.opponentBattlefield,
      ...Array.from({ length: 5 }, (_, index) => ({ ...wall, instanceId: 1300 + index })),
    ],
    stack: [
      {
        ...fixture.card('Llanowar Elves', { owner: 'opponent' }),
        objectType: GameObjectType.Ability,
      },
      ...Array.from({ length: 5 }, (_, index) => ({ ...base.stack[0]!, instanceId: 1404 - index })),
    ],
    stackCount: 6,
    targetArrows: [],
  }
}

/** Five Soldier tokens and three Treasures: identical permanents that share a pile. */
export function identicalTokensBoard(): BoardSnapshot {
  const base = midgameBoard()
  const { card } = createFixture(1500)
  const soldier = () => card('Soldier', { type: 'Token Creature — Soldier', pt: '1/1' })
  const treasure = () => card('Treasure', { type: 'Token Artifact — Treasure' })
  return {
    ...base,
    battlefield: [
      ...base.battlefield.filter((permanent) => /land/i.test(permanent.typeLine)),
      ...Array.from({ length: 5 }, soldier),
      ...Array.from({ length: 3 }, treasure),
    ],
    stack: [],
    stackCount: 0,
    targetArrows: [],
    legalActions: [],
  }
}

export function targetingBoard(): BoardSnapshot {
  const { board, card } = createFixture(2000)
  const goblin = card('Raging Goblin', {
    grpId: 94612,
    pt: '1/1',
    mana: '{R}',
    type: 'Creature — Goblin',
  })
  const spell = card('Shock', { mana: '{R}', type: 'Instant' })
  const targetsView: Extract<PromptView, { kind: 'targets' }> = {
    interactionKey: 1,
    kind: 'targets',
    message: 'SelectTargetsReq',
    source: { instanceId: spell.instanceId, name: 'Shock' },
    targetGroups: [{ index: 1, min: 1, max: 1, selected: 1 }],
    candidates: [
      {
        targetInstanceId: goblin.instanceId,
        targetIdx: 0,
        legalAction: 1,
        name: goblin.name,
        grpId: goblin.grpId,
        selected: false,
      },
      {
        targetInstanceId: 1,
        isPlayer: true,
        targetIdx: 0,
        legalAction: 1,
        name: 'You',
        grpId: 0,
        selected: false,
      },
      {
        targetInstanceId: 2,
        isPlayer: true,
        targetIdx: 0,
        legalAction: 2,
        name: 'Opponent',
        grpId: 0,
        selected: true,
      },
    ],
    canSubmit: true,
    waiting: false,
  }
  return {
    ...board({ battlefield: [goblin], stack: [spell] }),
    prompt: {
      ...targetsView,
      instruction: targetingInstruction(targetsView),
    },
  }
}

export function replacementBoard(): BoardSnapshot {
  const { board, card } = createFixture(2500)
  const fieryTemper = card('Fiery Temper', { mana: '{1}{R}{R}', type: 'Instant' })
  const kitchenImp = card('Kitchen Imp', { mana: '{3}{B}', type: 'Creature — Imp' })
  const replacementView: Extract<PromptView, { kind: 'replacement' }> = {
    interactionKey: 1,
    kind: 'replacement',
    message: 'SelectReplacementReq',
    replacementCandidates: [
      {
        replacementEffectId: 501,
        sourceInstanceId: fieryTemper.instanceId,
        name: fieryTemper.name,
        detail: 'Madness {R}',
      },
      {
        replacementEffectId: 502,
        sourceInstanceId: kitchenImp.instanceId,
        name: kitchenImp.name,
        detail: 'Madness {B}',
      },
    ],
    waiting: false,
  }
  return {
    ...board({ hand: [fieryTemper, kitchenImp] }),
    prompt: {
      ...replacementView,
      instruction: replacementInstruction(replacementView),
    },
  }
}

export type CastingVariant =
  'single mode' | 'multiple modes' | 'optional modes' | 'refused mana choices'

export function castingBoard(variant: CastingVariant): BoardSnapshot {
  const { board, card } = createFixture(3000)
  if (variant === 'refused mana choices') {
    const manaRow = (ctoId: number): CastingOptionCandidate => ({
      interactionKey: 2,
      ctoId,
      optionType: CastingTimeOptionType.ManaType,
      grpId: 0,
      abilityGrpId: 0,
      minSelect: 1,
      maxSelect: 1,
      selectionPayable: true,
      label: '',
      manaColors: [ManaColor.Black, ManaColor.Phyrexian],
      selectedManaColor: ManaColor.Black,
      modalOptions: [],
      selectNOptions: [],
    })
    const castingOptionsView: Extract<PromptView, { kind: 'castingOptions' }> = {
      interactionKey: 2,
      kind: 'castingOptions',
      message: 'Choose how to pay for Dismember',
      castingOptions: [manaRow(1), manaRow(2)],
    }
    return {
      ...board({
        battlefield: [
          card('Swamp', { type: 'Basic Land — Swamp' }),
          card('Swamp', { type: 'Basic Land — Swamp' }),
        ],
        opponentBattlefield: [
          card('Grizzly Bears', { type: 'Creature — Bear', owner: 'opponent' }),
        ],
      }),
      prompt: { ...castingOptionsView, instruction: castingInstruction(castingOptionsView) },
      actionNotice: UNPAYABLE_MANA_CHOICE_NOTICE,
    }
  }
  if (variant === 'optional modes') {
    const spell = card('Season of Weaving', { grpId: 92001, mana: '{4}{U}{U}', type: 'Sorcery' })
    const mode = (index: number, label: string) => ({
      index,
      grpId: 92010 + index,
      label,
      additionalCost: null,
      available: true,
      selectable: true,
      selected: false,
      selectedCount: 0,
    })
    const castingOptionsView: Extract<PromptView, { kind: 'castingOptions' }> = {
      interactionKey: 1,
      kind: 'castingOptions',
      message: 'Choose modes for Season of Weaving',
      castingOptions: [
        {
          interactionKey: 1,
          ctoId: 2,
          optionType: 10,
          grpId: 92001,
          abilityGrpId: 92002,
          minSelect: 0,
          maxSelect: 5,
          repeatsAllowed: true,
          selectionPayable: true,
          label: 'Choose up to five {P} worth of modes',
          manaColors: [],
          selectedManaColor: null,
          modalOptions: [
            mode(0, '{P} — Draw a card.'),
            mode(
              1,
              '{P}{P} — Choose an artifact or creature you control. Create a token that is a copy of it.',
            ),
            mode(2, "{P}{P}{P} — Return each nonland, nontoken permanent to its owner's hand."),
          ],
          selectNOptions: [],
        },
      ],
    }
    return {
      ...board({ stack: [spell] }),
      prompt: { ...castingOptionsView, instruction: castingInstruction(castingOptionsView) },
    }
  }
  if (variant === 'multiple modes') {
    const spell = card('Requisition Raid', { grpId: 90372, mana: '{W}', type: 'Sorcery' })
    const castingOptionsView: Extract<PromptView, { kind: 'castingOptions' }> = {
      interactionKey: 1,
      kind: 'castingOptions',
      message: 'Choose modes for Requisition Raid',
      castingOptions: [
        {
          interactionKey: 1,
          ctoId: 2,
          optionType: 10,
          grpId: 90372,
          abilityGrpId: 173711,
          minSelect: 1,
          maxSelect: 2,
          selectionPayable: true,
          label: 'Spree',
          manaColors: [],
          selectedManaColor: null,
          modalOptions: [
            {
              index: 0,
              grpId: 171743,
              label: '+ {1} — Destroy target artifact.',
              additionalCost: '{1}',
              available: true,
              selectable: true,
              selected: true,
            },
            {
              index: 1,
              grpId: 171745,
              label: '+ {1} — Put a +1/+1 counter on each creature target player controls.',
              additionalCost: '{1}',
              available: true,
              selectable: true,
              selected: true,
            },
            {
              index: 2,
              grpId: 171744,
              label: '+ {1} — Destroy target enchantment.',
              additionalCost: '{1}',
              available: false,
              selectable: false,
              selected: false,
            },
          ],
          selectNOptions: [],
        },
      ],
    }
    return {
      ...board({
        stack: [spell],
        opponentBattlefield: [card('Treasure', { type: 'Artifact — Treasure', owner: 'opponent' })],
      }),
      prompt: {
        ...castingOptionsView,
        instruction: castingInstruction(castingOptionsView),
      },
    }
  }
  const spell = card('Ice Magic', { grpId: 95912, mana: '{1}{U}', type: 'Instant' })
  const castingOptionsView: Extract<PromptView, { kind: 'castingOptions' }> = {
    interactionKey: 1,
    kind: 'castingOptions',
    message: 'Choose how to cast Ice Magic',
    castingOptions: [
      {
        interactionKey: 1,
        ctoId: 9,
        optionType: 10,
        grpId: 95912,
        abilityGrpId: 189137,
        minSelect: 1,
        maxSelect: 1,
        selectionPayable: false,
        label: 'Choose a mode',
        manaColors: [],
        selectedManaColor: null,
        modalOptions: [
          {
            index: 0,
            grpId: 189134,
            label: "Blizzard — {0} — Return target creature to its owner's hand.",
            additionalCost: '{0}',
            available: true,
            selectable: true,
            selected: false,
          },
          {
            index: 1,
            grpId: 189135,
            label:
              "Blizzara — {2} — Target creature's owner puts it on their choice of the top or bottom of their library.",
            additionalCost: '{2}',
            available: true,
            selectable: true,
            selected: false,
          },
          {
            index: 2,
            grpId: 189136,
            label: "Blizzaga — {5}{U} — Target creature's owner shuffles it into their library.",
            additionalCost: '{5}{U}',
            available: true,
            selectable: true,
            selected: false,
          },
        ],
        selectNOptions: [],
      },
    ],
  }
  const prompt: PromptView = {
    ...castingOptionsView,
    instruction: castingInstruction(castingOptionsView),
  }
  return { ...board({ stack: [spell] }), prompt }
}

export type SelectionVariant = 'text choices' | 'card choices' | 'legend rule' | 'zone search'

export function selectionBoard(variant: SelectionVariant): BoardSnapshot {
  const { board, card } = createFixture(4000)
  const hand = [
    card('Lightning Bolt', { grpId: 1001, mana: '{R}', art: ART.lightningBolt }),
    card('Giant Growth', { grpId: 1002, mana: '{G}', art: ART.giantGrowth }),
    card('Opt', { grpId: 1003, mana: '{U}', art: ART.opt }),
  ]
  if (variant === 'legend rule') {
    return legendRuleSelectionBoard(board, card)
  }
  if (variant === 'zone search') {
    const zone = (instanceId: number, name: string) => ({
      interactionKey: 1,
      instanceId,
      grpId: 0,
      name,
      zoneType: 0,
      selected: false,
      staticChoice: true,
    })
    const view: Extract<PromptView, { kind: 'selectN' }> = {
      interactionKey: 1,
      kind: 'selectN',
      message: 'Choose zones to search',
      selectNCandidates: [zone(32, 'Library'), zone(33, 'Graveyard')],
      minSelect: 0,
      maxSelect: 2,
      canSubmit: true,
      declineLabel: "Don't search",
    }
    return {
      ...board({ stack: [card("Ral's Dispersal", { mana: '{3}{U}{U}', type: 'Instant' })] }),
      prompt: { ...view, instruction: selectionInstruction(view) },
    }
  }
  const selectNView: Extract<PromptView, { kind: 'selectN' }> = {
    interactionKey: 1,
    kind: 'selectN',
    message: variant === 'card choices' ? 'Choose a card' : 'SelectNReq (1/2 selected)',
    selectNCandidates:
      variant === 'card choices'
        ? hand.map((candidate) => ({
            interactionKey: 1,
            instanceId: candidate.instanceId,
            grpId: candidate.grpId,
            name: candidate.name,
            zoneType: 2,
            selected: false,
            staticChoice: false,
          }))
        : [
            {
              interactionKey: 1,
              instanceId: 1,
              grpId: 0,
              name: 'White',
              zoneType: 0,
              selected: true,
              staticChoice: true,
            },
            {
              interactionKey: 1,
              instanceId: 2,
              grpId: 0,
              name: 'Blue',
              zoneType: 0,
              selected: false,
              staticChoice: true,
            },
            {
              interactionKey: 1,
              instanceId: 3,
              grpId: 0,
              name: 'Black',
              zoneType: 0,
              selected: false,
              staticChoice: true,
            },
          ],
    minSelect: 1,
    maxSelect: variant === 'card choices' ? 1 : 2,
    canSubmit: variant !== 'card choices',
  }
  return {
    ...board({
      hand: variant === 'card choices' ? hand : [],
      stack: [card('Collected Company', { mana: '{3}{G}', type: 'Instant' })],
    }),
    prompt: {
      ...selectNView,
      instruction: selectionInstruction(selectNView),
    },
  }
}

/** Two same-named legendary permanents: the original and a token copy of it. */
function legendRuleSelectionBoard(
  board: ReturnType<typeof createFixture>['board'],
  card: ReturnType<typeof createFixture>['card'],
): BoardSnapshot {
  const options = {
    grpId: 1010,
    mana: '{1}{W}',
    pt: '2/1',
    type: 'Legendary Creature — Human Soldier',
    art: ART.thalia,
  }
  const original = card('Thalia, Guardian of Thraben', options)
  const copy = { ...card('Thalia, Guardian of Thraben', options), objectType: 2, copy: true }
  const selectNView: Extract<PromptView, { kind: 'selectN' }> = {
    interactionKey: 1,
    kind: 'selectN',
    message: 'Choose a legendary permanent to keep',
    selectNCandidates: [original, copy].map((candidate) => ({
      interactionKey: 1,
      instanceId: candidate.instanceId,
      grpId: candidate.grpId,
      name: candidate.name,
      zoneType: 3,
      selected: false,
      staticChoice: false,
    })),
    minSelect: 1,
    maxSelect: 1,
    canSubmit: false,
  }
  return {
    ...board({ battlefield: [original, copy] }),
    prompt: { ...selectNView, instruction: selectionInstruction(selectNView) },
  }
}

export type NumericInputVariant = 'minimum' | 'chosen' | 'maximum' | 'waiting'

export function numericInputBoard(variant: NumericInputVariant): BoardSnapshot {
  const { board, card } = createFixture(4500)
  const source = card('Wildborn Preserver', {
    mana: '{1}{G}',
    pt: '2/2',
    type: 'Creature — Elf Archer',
  })
  const value = variant === 'minimum' ? 0 : variant === 'maximum' ? 3 : 2
  const waiting = variant === 'waiting'
  const numericInputView: Extract<PromptView, { kind: 'numericInput' }> = {
    interactionKey: 1,
    kind: 'numericInput',
    decrementEnabled: value > 0,
    incrementEnabled: value < 3,
    message: 'Choose X for Wildborn Preserver',
    numericValue: value,
    numericMin: 0,
    numericMax: 3,
    numericStep: 1,
    canSubmit: !waiting,
    waiting,
  }
  return {
    ...board({ battlefield: [source] }),
    prompt: {
      ...numericInputView,
      instruction: numericInstruction(numericInputView),
    },
  }
}

export function combatBoard(defenders: 'opponent' | 'choice' = 'opponent'): BoardSnapshot {
  const { board, card } = createFixture(5000)
  const goblin = card('Raging Goblin', {
    grpId: 94612,
    pt: '1/1',
    mana: '{R}',
    type: 'Creature — Goblin',
  })
  const walker =
    defenders === 'choice'
      ? card('Liliana of the Veil', { type: 'Legendary Planeswalker — Liliana', owner: 'opponent' })
      : null
  const attackersView: Extract<PromptView, { kind: 'attackers' }> = {
    interactionKey: 1,
    kind: 'attackers',
    message: 'DeclareAttackersReq',
    attackers: [
      {
        attackerInstanceId: goblin.instanceId,
        optionIndex: 0,
        damageRecipient: { type: 1, playerSystemSeatId: 2 },
        damageRecipientKey: '1:0:2:0',
        damageRecipientName: 'Opponent',
        name: goblin.name,
        grpId: goblin.grpId,
        selected: !walker,
      },
    ],
    canSubmit: true,
    waiting: false,
  }
  if (walker) {
    attackersView.attackers.push({
      ...attackersView.attackers[0]!,
      damageRecipient: { type: 2, planeswalkerInstanceId: walker.instanceId },
      damageRecipientKey: '2:0:0:' + walker.instanceId,
      damageRecipientName: walker.name,
    })
  }
  return {
    ...board({ battlefield: [goblin], opponentBattlefield: walker ? [walker] : [] }),
    prompt: {
      ...attackersView,
      instruction: attackersInstruction(attackersView),
    },
  }
}

export function openingHandBoard(): BoardSnapshot {
  const { board, card, land } = createFixture(5500)
  const hand = [
    land('Forest'),
    land('Forest'),
    land('Island'),
    card('Llanowar Elves', {
      pt: '1/1',
      mana: '{G}',
      type: 'Creature — Elf Druid',
      art: ART.llanowarElves,
    }),
    card('Opt', { mana: '{U}', type: 'Instant', art: ART.opt }),
    card('Giant Growth', { mana: '{G}', type: 'Instant', art: ART.giantGrowth }),
    card('Questing Beast', {
      pt: '4/4',
      mana: '{2}{G}{G}',
      type: 'Creature — Beast',
      art: ART.questingBeast,
    }),
  ]
  const mulliganView: Extract<PromptView, { kind: 'mulligan' }> = {
    kind: 'mulligan',
    result: mulliganCost({ mulliganType: MulliganType.London }),
    message: 'Your opening hand',
    interactionKey: 1,
    waiting: false,
    canSubmit: true,
  }
  return {
    ...board({ hand, opponentHandCount: 7, libraryCount: 53, turnNumber: 0, phase: '-' }),
    canPass: false,
    prompt: {
      ...mulliganView,
      instruction: mulliganInstruction(mulliganView),
    },
  }
}

export function outsideHandBoard(): BoardSnapshot {
  const { action, board, card, land } = createFixture(6000)
  const bolt = card('Lightning Bolt', {
    grpId: 1101,
    mana: '{R}',
    type: 'Instant',
    art: ART.lightningBolt,
  })
  const familiar = card('Bramble Familiar', {
    grpId: 901,
    mana: '{1}{G}',
    type: 'Creature — Elemental Raccoon',
  })
  const fetchQuest = {
    ...familiar,
    grpId: 902,
    name: 'Fetch Quest',
    typeLine: 'Sorcery — Adventure',
  }
  const extras = Array.from({ length: 8 }, (_, index) =>
    card(`Playable spell ${index + 1}`, { mana: '{1}{U}' }),
  )
  const actions = [
    action('Cast Lightning Bolt (Flashback) from graveyard', {
      card: bolt,
      actionType: ActionType.Cast,
      zoneType: ZoneType.Graveyard,
      abilityGrpId: 35,
    }),
    action('Cast Bramble Familiar (Adventure) from exile', {
      card: familiar,
      actionType: ActionType.CastAdventure,
      zoneType: ZoneType.Exile,
      facetId: 11,
      uniqueAbilityId: 701,
    }),
    action('Cast Bramble Familiar (Adventure alternate) from exile', {
      card: familiar,
      actionType: ActionType.CastAdventure,
      zoneType: ZoneType.Exile,
      facetId: 11,
      uniqueAbilityId: 702,
    }),
    action('Use Bramble Familiar from exile', {
      card: familiar,
      actionType: 99 as ActionType,
      zoneType: ZoneType.Exile,
    }),
    action('Cast Fetch Quest from exile', {
      card: fetchQuest,
      actionType: ActionType.CastAdventure,
      zoneType: ZoneType.Exile,
      facetId: 12,
      uniqueAbilityId: 703,
    }),
    action('Cast Fetch Quest (alternate) from exile', {
      card: fetchQuest,
      actionType: ActionType.CastAdventure,
      zoneType: ZoneType.Exile,
      facetId: 12,
      uniqueAbilityId: 704,
    }),
    ...extras.map((candidate, index) =>
      action(`Cast ${candidate.name}`, {
        card: candidate,
        actionType: ActionType.Cast,
        zoneType: index < 4 ? ZoneType.Graveyard : ZoneType.Exile,
      }),
    ),
  ]
  return board({
    hand: [card('Giant Growth', { mana: '{G}', art: ART.giantGrowth }), land('Forest')],
    graveyard: [bolt, land('Mountain'), ...extras.slice(0, 4)],
    exile: [familiar, ...extras.slice(4)],
    legalActions: actions,
    nonHandActionCards: [
      ...actions.slice(1, 4).map((legalAction) => ({ action: legalAction, card: familiar })),
      ...actions.slice(4, 6).map((legalAction) => ({ action: legalAction, card: fetchQuest })),
    ],
  })
}

export function replayDecisionBoard(): BoardSnapshot {
  const board = castingBoard('multiple modes')
  const card = createFixture(6500).card('Giant Growth', {
    mana: '{G}',
    type: 'Instant',
    art: ART.giantGrowth,
  })
  return { ...board, graveyard: [card], viewer: { ...board.viewer, graveyardCount: 1 } }
}

export function tallStackDecisionBoard(): BoardSnapshot {
  const board = crowdedBoard()
  const optionalActionView: Extract<PromptView, { kind: 'optionalAction' }> = {
    interactionKey: 1,
    kind: 'optionalAction',
    message: 'Optional action for Coastal Piracy',
    result: "Choose whether to use Coastal Piracy's optional effect.",
    canSubmit: true,
  }
  return {
    ...board,
    stack: [{ ...board.stack[1]!, instanceId: 6600 }, ...board.stack],
    stackCount: 7,
    prompt: {
      ...optionalActionView,
      instruction: optionalActionInstruction(optionalActionView),
    },
  }
}

export function interruptedBoard(): BoardSnapshot {
  return { ...midgameBoard(), connected: false, status: 'disconnected' }
}

/** The opponent's main phase with nothing offered to the viewer: the engine is deciding. */
export function opponentDecidingBoard(): BoardSnapshot {
  const board = midgameBoard()
  const opponentSeatId = board.opponentSeatId
  return {
    ...board,
    activeSeatId: opponentSeatId,
    prioritySeatId: opponentSeatId,
    decisionSeatId: opponentSeatId,
    viewer: { ...board.viewer, hasPriority: false, isActive: false },
    opponent: { ...board.opponent!, hasPriority: true, isActive: true },
    stack: [],
    stackCount: 0,
    targetArrows: [],
    legalActions: [],
    nonHandActionCards: [],
    preparedSpells: [],
    canPass: false,
    prompt: null,
  }
}

export function outcomeBoard(): BoardSnapshot {
  return {
    ...midgameBoard(),
    gameOver: true,
    outcome: {
      resultType: 3,
      reason: 1,
      winningTeamId: 1,
      viewerTeamId: 1,
      viewerResult: 'win',
      title: 'Victory',
      detail: 'You won the game.',
    },
    legalActions: [],
    canPass: false,
  }
}

export type AttachmentStage = 'attached' | 'counter changed' | 'reattached'

const attachmentMetadata = new Map<number, CardMeta>([
  [
    101,
    {
      grpId: 101,
      name: "Ajani's Pridemate",
      types: 'Creature',
      subtypes: 'Cat Soldier',
      manaCost: '{1}{W}',
      power: '2',
      toughness: '2',
      imageUrl: null,
    },
  ],
  [
    102,
    {
      grpId: 102,
      name: 'Pacifism',
      types: 'Enchantment',
      subtypes: 'Aura',
      manaCost: '{1}{W}',
      imageUrl: null,
    },
  ],
  [
    103,
    {
      grpId: 103,
      name: 'Swiftfoot Boots',
      types: 'Artifact',
      subtypes: 'Equipment',
      manaCost: '{2}',
      imageUrl: null,
    },
  ],
  [
    104,
    {
      grpId: 104,
      name: 'Llanowar Elves',
      types: 'Creature',
      subtypes: 'Elf Druid',
      manaCost: '{G}',
      power: '1',
      toughness: '1',
      imageUrl: ART.llanowarElves,
    },
  ],
])

function counter(id: number, target: number, type: number, count: number): AnnotationInfo {
  return {
    id,
    type: [14],
    affectedIds: [target],
    details: [
      { key: 'counter_type', valueInt32: [type] },
      { key: 'count', valueInt32: [count] },
    ],
  }
}

function swiftfootKeywords(id: number, target: number): AnnotationInfo {
  return {
    id,
    type: [9, 51],
    affectorId: 103,
    affectedIds: [target],
    details: [
      { key: 'grpid', valueInt32: [grantedKeywordRow('Haste')] },
      { key: 'grpid', valueInt32: [grantedKeywordRow('Hexproof')] },
    ],
  }
}

export function attachmentsBoard(stage: AttachmentStage): BoardSnapshot {
  const objects = [
    {
      instanceId: 101,
      grpId: 101,
      controllerSeatId: 1,
      ownerSeatId: 1,
      power: { value: 7 },
      toughness: { value: 5 },
    },
    { instanceId: 102, grpId: 102, controllerSeatId: 2, ownerSeatId: 2 },
    { instanceId: 103, grpId: 103, controllerSeatId: 1, ownerSeatId: 1 },
    {
      instanceId: 104,
      grpId: 104,
      controllerSeatId: 2,
      ownerSeatId: 2,
      power: { value: 1 },
      toughness: { value: 1 },
    },
  ]
  const initial = applyGsm(EMPTY_GAME_STATE, {
    type: GameStateType.Full,
    gameStateId: 1,
    turnInfo: { activePlayer: 1, priorityPlayer: 1, turnNumber: 4, phase: 2 },
    players: [
      { systemSeatNumber: 1, lifeTotal: 23 },
      { systemSeatNumber: 2, lifeTotal: 20 },
    ],
    zones: [{ zoneId: 30, type: ZoneType.Battlefield, objectInstanceIds: [101, 102, 103, 104] }],
    gameObjects: objects,
    persistentAnnotations: [
      { id: 1, type: [20], affectorId: 102, affectedIds: [101] },
      { id: 2, type: [20], affectorId: 103, affectedIds: [101] },
      counter(3, 101, 1, 3),
      counter(4, 104, 172, 2),
      swiftfootKeywords(5, 101),
    ],
  })
  const grown = applyGsm(initial, {
    gameStateId: 2,
    gameObjects: [{ ...objects[0], power: { value: 8 }, toughness: { value: 6 } }],
    persistentAnnotations: [counter(3, 101, 1, 4)],
  })
  const reattached = applyGsm(grown, {
    gameStateId: 3,
    gameObjects: [
      { ...objects[0], power: { value: 2 }, toughness: { value: 2 } },
      { ...objects[3], power: { value: 3 }, toughness: { value: 1 } },
    ],
    zones: [
      { zoneId: 30, type: ZoneType.Battlefield, objectInstanceIds: [101, 103, 104] },
      { zoneId: 31, type: 5, ownerSeatId: 2, objectInstanceIds: [102] },
    ],
    diffDeletedPersistentAnnotationIds: [1, 3, 4, 5],
    persistentAnnotations: [
      { id: 2, type: [20], affectorId: 103, affectedIds: [104] },
      swiftfootKeywords(6, 104),
    ],
  })
  const state = stage === 'counter changed' ? grown : stage === 'reattached' ? reattached : initial
  const projection = buildBoardProjection(
    { ...state, actions: [{ actionType: 2, instanceId: 103, grpId: 103 }] },
    attachmentMetadata,
    false,
  )
  return { ...createFixture(7000).board(), ...projection, gameStateId: state.gameStateId }
}

const heldMetadata = new Map<number, CardMeta>(
  [
    { name: 'Banisher Priest', types: 'Creature', subtypes: 'Human Cleric', manaCost: '{1}{W}{W}' },
    { name: 'Memory Trap', types: 'Enchantment', manaCost: '{2}{W}' },
    { name: 'Llanowar Elves', types: 'Creature', manaCost: '{G}', imageUrl: ART.llanowarElves },
    {
      name: 'Questing Beast',
      types: 'Creature',
      manaCost: '{2}{G}{G}',
      imageUrl: ART.questingBeast,
    },
    { name: 'Wall of Omens', types: 'Creature', manaCost: '{1}{W}', imageUrl: ART.wallOfOmens },
    {
      name: 'Pacifism',
      types: 'Enchantment',
      subtypes: 'Aura',
      manaCost: '{1}{W}',
      imageUrl: ART.pacifism,
    },
    { name: 'Bane Alley Broker', types: 'Creature', manaCost: '{1}{U}{B}' },
  ].map((meta, i) => [201 + i, { grpId: 201 + i, imageUrl: null, ...meta }]),
)

type HeldObject = {
  card: string
  seat: 1 | 2
  /** The permanent holding this card in exile. */
  by?: number
  /** The permanent this Aura enchants. */
  on?: number
  pt?: [number, number]
  tapped?: boolean
  faceDown?: boolean
}

function heldBoard(cards: HeldObject[]): BoardSnapshot {
  const objects = cards.map(({ card, seat, by, pt, tapped, faceDown }, i) => ({
    instanceId: 301 + i,
    grpId: [...heldMetadata.values()].find((meta) => meta.name === card)?.grpId ?? 0,
    type: GameObjectType.Card,
    zoneId: by ? 31 : 30,
    controllerSeatId: seat,
    ownerSeatId: seat,
    visibility: Visibility.Public,
    ...(pt && { power: { value: pt[0] }, toughness: { value: pt[1] } }),
    ...(tapped && { isTapped: true }),
    ...(faceDown && { isFacedown: true }),
  }))
  const inZone = (zoneId: number) =>
    objects.filter((object) => object.zoneId === zoneId).map((object) => object.instanceId)
  const state = applyGsm(EMPTY_GAME_STATE, {
    type: GameStateType.Full,
    gameStateId: 1,
    turnInfo: { activePlayer: 1, priorityPlayer: 1, turnNumber: 6, phase: 2 },
    players: [
      { systemSeatNumber: 1, lifeTotal: 17 },
      { systemSeatNumber: 2, lifeTotal: 14 },
    ],
    zones: [
      { zoneId: 30, type: ZoneType.Battlefield, objectInstanceIds: inZone(30) },
      { zoneId: 31, type: ZoneType.Exile, objectInstanceIds: inZone(31) },
    ],
    gameObjects: objects,
    persistentAnnotations: cards.flatMap(({ by, on }, i): AnnotationInfo[] => [
      ...(by
        ? [
            {
              id: 400 + i,
              type: [AnnotationType.DisplayCardUnderCard],
              affectorId: by,
              affectedIds: [301 + i],
              details: [{ key: 'TemporaryZoneTransfer', valueInt32: [1] }],
            },
          ]
        : []),
      ...(on
        ? [
            {
              id: 500 + i,
              type: [AnnotationType.Attachment],
              affectorId: 301 + i,
              affectedIds: [on],
            },
          ]
        : []),
    ]),
  })
  const projection = buildBoardProjection(state, heldMetadata, false)
  return { ...createFixture(7500).board(), ...projection, gameStateId: 1 }
}

/** Each player has a permanent that exiled one of the other's cards. */
export function heldCardsBoard(): BoardSnapshot {
  return heldBoard([
    { card: 'Banisher Priest', seat: 1, pt: [2, 2] },
    { card: 'Questing Beast', seat: 2, by: 301, pt: [4, 4] },
    { card: 'Memory Trap', seat: 2 },
    { card: 'Wall of Omens', seat: 1, by: 303, pt: [0, 4] },
    { card: 'Banisher Priest', seat: 1, pt: [2, 2] },
    { card: 'Llanowar Elves', seat: 2, pt: [1, 1] },
  ])
}

/** A tapped creature under an Aura holds two known cards and one the viewer may not see. */
export function severalHeldCardsBoard(): BoardSnapshot {
  return heldBoard([
    { card: 'Bane Alley Broker', seat: 2, pt: [0, 3], tapped: true },
    { card: 'Llanowar Elves', seat: 2, by: 301, pt: [1, 1] },
    { card: 'Questing Beast', seat: 2, by: 301, pt: [4, 4] },
    { card: '', seat: 2, by: 301, faceDown: true },
    { card: 'Pacifism', seat: 1, on: 301 },
    { card: 'Banisher Priest', seat: 1, pt: [2, 2] },
    { card: 'Wall of Omens', seat: 2, by: 306, pt: [0, 4] },
    ...Array.from({ length: 6 }, (_, i) => ({
      card: 'Llanowar Elves',
      seat: i % 2 ? (1 as const) : (2 as const),
      pt: [1, 1] as [number, number],
    })),
  ])
}

export function motionBoards(): BoardSnapshot[] {
  const { board, card, land } = createFixture(8000)
  const bolt = card('Lightning Bolt', {
    id: 8101,
    grpId: 1101,
    mana: '{R}',
    type: 'Instant',
    art: ART.lightningBolt,
  })
  const forest = land('Forest', { id: 8102 })
  const base = board({
    hand: [bolt],
    battlefield: [forest],
    opponentBattlefield: [land('Mountain', { id: 8103, owner: 'opponent' })],
  })
  const cast = {
    ...base,
    gameStateId: 2,
    hand: [],
    stack: [bolt],
    stackCount: 1,
    presentation: {
      seq: 1,
      lagging: false,
      hints: [{ kind: 'cast' as const, affectedIds: [bolt.instanceId], category: 'CastSpell' }],
      moves: [
        {
          key: '1:8101:hand:stack',
          instanceId: bolt.instanceId,
          from: 'hand' as const,
          to: 'stack' as const,
          fromOwnerSeatId: 1,
          toOwnerSeatId: 0,
          card: bolt,
          category: 'CastSpell',
          hidden: false,
        },
      ],
    },
  }
  const resolved = {
    ...cast,
    gameStateId: 3,
    stack: [],
    stackCount: 0,
    graveyard: [bolt],
    opponent: cast.opponent ? { ...cast.opponent, lifeTotal: 17 } : null,
    presentation: {
      seq: 2,
      lagging: false,
      hints: [{ kind: 'resolve' as const, affectedIds: [bolt.instanceId], category: 'Resolve' }],
      moves: [
        {
          key: '2:8101:stack:graveyard',
          instanceId: bolt.instanceId,
          from: 'stack' as const,
          to: 'graveyard' as const,
          fromOwnerSeatId: 0,
          toOwnerSeatId: 1,
          card: bolt,
          category: 'Resolve',
          hidden: false,
        },
      ],
    },
  }
  return [base, cast, resolved]
}

/**
 * The engine refused to pay for a spell automatically and offered the same window again, with
 * mana abilities on the two untapped lands.
 */
export function unpayableCostBoard(notice: string): BoardSnapshot {
  const { action, board, card, land } = createFixture(4000)
  const helix = card('Lightning Helix', { mana: '{R}{W}', type: 'Instant', playable: true })
  const mountain = land('Mountain')
  const plains = land('Plains')
  const tapped = land('Mountain', { tapped: true })
  const bears = card('Grizzly Bears', { pt: '2/2', type: 'Creature — Bear' })
  return {
    ...board({
      hand: [helix, card('Shock', { mana: '{R}', type: 'Instant', playable: true })],
      battlefield: [mountain, plains, tapped, bears],
      opponentBattlefield: [card('Serra Angel', { pt: '4/4', owner: 'opponent' })],
      legalActions: [
        action('Cast Lightning Helix', { card: helix }),
        action('Use Mountain', { card: mountain, actionType: ActionType.ActivateMana }),
        action('Use Plains', { card: plains, actionType: ActionType.ActivateMana }),
      ],
    }),
    actionNotice: notice,
    manaSourceHints: [mountain.instanceId, plains.instanceId],
  }
}

/** A refused payment with three identical untapped Plains offered for mana: one hinted pile. */
export function unpayableCostPileBoard(notice: string): BoardSnapshot {
  const { action, board, card, land } = createFixture(4100)
  const helix = card('Lightning Helix', { mana: '{R}{W}', type: 'Instant', playable: true })
  const plains = [land('Plains'), land('Plains'), land('Plains')]
  return {
    ...board({
      hand: [helix],
      battlefield: [...plains, card('Grizzly Bears', { pt: '2/2', type: 'Creature — Bear' })],
      opponentBattlefield: [card('Serra Angel', { pt: '4/4', owner: 'opponent' })],
      legalActions: [
        action('Cast Lightning Helix', { card: helix }),
        ...plains.map((source) =>
          action('Use Plains', { card: source, actionType: ActionType.ActivateMana }),
        ),
      ],
    }),
    actionNotice: notice,
    manaSourceHints: plains.map((source) => source.instanceId),
  }
}

/**
 * Beast Within castable: the engine's automatic payment taps two of the three piled Forests and
 * the lone Mountain; the Islands stay out. `badged` crowds the paying tiles with the badges they can
 * carry: the Forests and the Mountain are marked "Tap for mana", as after a refused payment, and a
 * Mutavault offered Activate pays in place of one Forest.
 */
export function paymentPreviewBoard(badged = false): BoardSnapshot {
  const { action, board, card, land } = createFixture(4200)
  const beast = card('Beast Within', { mana: '{2}{G}', type: 'Instant', playable: true })
  const forests = [land('Forest'), land('Forest'), land('Forest')]
  const mountain = land('Mountain')
  const mutavault = land('Mutavault', { activatable: true })
  const hinted = [...forests, mountain]
  return {
    ...board({
      hand: [beast, card('Grizzly Bears', { mana: '{1}{G}', pt: '2/2', type: 'Creature — Bear' })],
      battlefield: [
        ...forests,
        mountain,
        ...(badged ? [mutavault] : []),
        land('Island'),
        land('Island'),
        card('Llanowar Elves', { pt: '1/1', type: 'Creature — Elf Druid' }),
      ],
      opponentBattlefield: [card('Serra Angel', { pt: '4/4', owner: 'opponent' })],
      legalActions: [
        action('Cast Beast Within', {
          card: beast,
          payWith: badged
            ? [forests[0]!, mountain, mutavault]
            : [forests[0]!, forests[1]!, mountain],
        }),
        ...(badged
          ? [
              ...hinted.map((source) =>
                action(`Use ${source.name}`, { card: source, actionType: ActionType.ActivateMana }),
              ),
              action('Activate Mutavault', { card: mutavault, actionType: ActionType.Activate }),
            ]
          : []),
      ],
    }),
    ...(badged ? { manaSourceHints: hinted.map((source) => source.instanceId) } : {}),
  }
}

/** The opponent's turn: a spell the engine priced above its printed cost, and a commander it did not price. */
export function unavailablePricesBoard(): BoardSnapshot {
  const { board, card } = createFixture(4300)
  const opt = card('Opt', { mana: '{U}', type: 'Instant' })
  const commander = card('Questing Beast', { mana: '{2}{G}{G}', pt: '4/4' })
  return {
    ...board({ activeSeat: 'opponent', hand: [{ ...opt, inactiveCastCost: '{1}{U}' }] }),
    commandZone: [{ ...commander, commanderTax: 2 }],
  }
}

/** Two blocked attackers, so one pair can be read apart from the other. */
export function blockedCombatBoard(): BoardSnapshot {
  const { board, card } = createFixture(5200)
  const attacker = (name: string) => ({
    ...card(name, { pt: '3/3', attacking: true, tapped: true }),
    attackTargetId: 2,
    blocked: true,
  })
  const [first, second] = [attacker('Hill Giant'), attacker('Centaur Courser')]
  const blocker = (name: string, id: number) => ({
    ...card(name, { pt: '2/2', owner: 'opponent' }),
    blocking: [id],
  })
  return board({
    phase: 'Combat',
    step: 'DeclareBlock',
    battlefield: [first, second],
    opponentBattlefield: [
      blocker('Grizzly Bears', first.instanceId),
      blocker('Runeclaw Bear', second.instanceId),
    ],
  })
}

/** Plate markers for counters on a player, read from `Counter` rows as the board reads them. */
export function playerCounters(seat: number, counters: Array<[type: number, count: number]>) {
  const rows = counters.map(([type, count], index) => ({
    id: 9000 + index,
    type: [AnnotationType.Counter],
    affectedIds: [seat],
    details: [
      { key: 'count', valueInt32: [count] },
      { key: 'counter_type', valueInt32: [type] },
    ],
  }))
  return seatMarkers(rows, new Map()).get(seat) ?? []
}
