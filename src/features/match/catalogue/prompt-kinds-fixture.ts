import { blockersInstruction } from '@engine/runtime/prompts/blockers'
import { damageInstruction } from '@engine/runtime/prompts/damage'
import { distributionInstruction } from '@engine/runtime/prompts/distribution'
import { orderInstruction } from '@engine/runtime/prompts/order'
import { paymentInstruction } from '@engine/runtime/prompts/payment'
import { ActionType } from '@engine/generated/gre'
import type { BoardSnapshot } from '@engine/runtime/snapshot'
import type {
  BlockersPromptView,
  CardNamePromptView,
  DamagePromptView,
  DistributionPromptView,
  OrderPromptView,
  PaymentPromptView,
} from '@engine/state/gre-prompt-types'
import { createFixture } from './fixture-builder'

/** The opponent attacks with two creatures; one untapped creature may block either. */
export function blockersBoard(): BoardSnapshot {
  const { board, card } = createFixture(7100)
  const goblin = card('Raging Goblin', {
    pt: '1/1',
    mana: '{R}',
    type: 'Creature — Goblin',
    attacking: true,
    owner: 'opponent',
  })
  const giant = card('Hill Giant', {
    pt: '3/3',
    mana: '{3}{R}',
    type: 'Creature — Giant',
    attacking: true,
    owner: 'opponent',
  })
  const bears = card('Grizzly Bears', { pt: '2/2', mana: '{1}{G}', type: 'Creature — Bear' })
  const view: BlockersPromptView = {
    interactionKey: 1,
    kind: 'blockers',
    message: 'Declare blockers (0 assigned)',
    blockers: [
      {
        blockerInstanceId: bears.instanceId,
        blockerName: bears.name,
        blockerGrpId: bears.grpId,
        attackers: [goblin, giant].map((attacker) => ({
          attackerInstanceId: attacker.instanceId,
          name: attacker.name,
          grpId: attacker.grpId,
          selected: false,
        })),
      },
    ],
    canSubmit: true,
    waiting: false,
  }
  return {
    ...board({
      battlefield: [bears],
      opponentBattlefield: [goblin, giant],
      activeSeat: 'opponent',
      priority: 'self',
      phase: 'Combat',
      step: 'DeclareBlock',
    }),
    prompt: { ...view, instruction: blockersInstruction(view) },
  }
}

/** One attacker blocked by two creatures splits its damage between them. */
export function damageAssignmentBoard(): BoardSnapshot {
  const { board, card } = createFixture(7200)
  const wurm = card('Craw Wurm', {
    pt: '6/4',
    mana: '{4}{G}{G}',
    type: 'Creature — Wurm',
    attacking: true,
  })
  const bears = card('Grizzly Bears', {
    pt: '2/2',
    mana: '{1}{G}',
    type: 'Creature — Bear',
    owner: 'opponent',
  })
  const giant = card('Hill Giant', {
    pt: '3/3',
    mana: '{3}{R}',
    type: 'Creature — Giant',
    owner: 'opponent',
  })
  const view: DamagePromptView = {
    interactionKey: 1,
    kind: 'assignDamage',
    message: 'AssignDamageReq',
    asksIgnoreBlockers: false,
    damageAssigners: [
      {
        interactionKey: 1,
        instanceId: wurm.instanceId,
        name: wurm.name,
        grpId: wurm.grpId,
        totalDamage: 6,
        assignedTotal: 5,
        canIgnoreBlockers: false,
        assignments: [
          {
            interactionKey: 1,
            instanceId: bears.instanceId,
            name: bears.name,
            grpId: bears.grpId,
            minDamage: 0,
            maxDamage: 6,
            assignedDamage: 2,
            isDefender: false,
          },
          {
            interactionKey: 1,
            instanceId: giant.instanceId,
            name: giant.name,
            grpId: giant.grpId,
            minDamage: 0,
            maxDamage: 6,
            assignedDamage: 3,
            isDefender: false,
          },
        ],
      },
    ],
    canSubmit: false,
    waiting: false,
  }
  return {
    ...board({
      battlefield: [wurm],
      opponentBattlefield: [bears, giant],
      phase: 'Combat',
      step: 'CombatDamage',
    }),
    prompt: { ...view, instruction: damageInstruction(view) },
  }
}

/** A spell is being paid for, with a land and a mana creature offered as sources. */
export function paymentBoard(): BoardSnapshot {
  const { board, card, land } = createFixture(7300)
  const forest = land('Forest')
  const elves = card('Llanowar Elves', {
    pt: '1/1',
    mana: '{G}',
    type: 'Creature — Elf Druid',
    rules: '{T}: Add {G}.',
  })
  const growth = card('Giant Growth', {
    mana: '{G}',
    type: 'Instant',
    rules: 'Target creature gets +3/+3 until end of turn.',
  })
  const view: PaymentPromptView = {
    interactionKey: 1,
    kind: 'payCosts',
    message: 'Pay costs',
    source: { instanceId: growth.instanceId, name: growth.name },
    payCostCandidates: [forest, elves].map((source, actionIndex) => ({
      interactionKey: 1,
      actionIndex,
      actionType: ActionType.MakePayment,
      instanceId: source.instanceId,
      grpId: source.grpId,
      abilityGrpId: 0,
      name: source.name,
    })),
    canSubmit: true,
    waiting: false,
  }
  return {
    ...board({ battlefield: [forest, elves], stack: [growth] }),
    prompt: { ...view, instruction: paymentInstruction(view) },
  }
}

/** A resolving permanent asks the player to name a card. */
export function cardNameBoard(): BoardSnapshot {
  const { board, card } = createFixture(7400)
  const needle = card('Pithing Needle', {
    mana: '{1}',
    type: 'Artifact',
    rules:
      "As Pithing Needle enters, choose a card name. Activated abilities of sources with the chosen name can't be activated unless they're mana abilities.",
  })
  const view: CardNamePromptView = {
    interactionKey: 1,
    kind: 'cardNameInput',
    message: 'Choose a card name',
    instruction: 'Name a card for Pithing Needle.',
    source: { instanceId: needle.instanceId, name: needle.name },
    value: 'Llanowar Elves',
    validationError: '',
    canSubmit: true,
    waiting: false,
  }
  return { ...board({ stack: [needle] }), prompt: view }
}

/** A spell divides its damage between two creatures. */
export function distributionBoard(): BoardSnapshot {
  const { board, card } = createFixture(7500)
  const bolt = card('Arc Lightning', {
    mana: '{2}{R}',
    type: 'Sorcery',
    rules: 'Arc Lightning deals 3 damage divided as you choose among one, two, or three targets.',
  })
  const elves = card('Llanowar Elves', {
    pt: '1/1',
    mana: '{G}',
    type: 'Creature — Elf Druid',
    owner: 'opponent',
  })
  const goblin = card('Raging Goblin', {
    pt: '1/1',
    mana: '{R}',
    type: 'Creature — Goblin',
    owner: 'opponent',
  })
  const view: DistributionPromptView = {
    interactionKey: 1,
    kind: 'distribution',
    message: 'Distribute the amount',
    source: { instanceId: bolt.instanceId, name: bolt.name },
    distributionCandidates: [elves, goblin].map((target) => ({
      instanceId: target.instanceId,
      grpId: target.grpId,
      name: target.name,
      amount: target === elves ? 2 : 1,
      minAmount: 1,
    })),
    minSelect: 3,
    maxSelect: 3,
    canSubmit: true,
    waiting: false,
  }
  return {
    ...board({ opponentBattlefield: [elves, goblin], stack: [bolt] }),
    prompt: { ...view, instruction: distributionInstruction(view) },
  }
}

/** Three cards go to the bottom of the library in a chosen order; one is placed. */
export function orderBoard(): BoardSnapshot {
  const { board, card } = createFixture(7600)
  const ponder = card('Ponder', {
    mana: '{U}',
    type: 'Sorcery',
    rules:
      'Look at the top three cards of your library, then put them back in any order. You may shuffle. Draw a card.',
  })
  const cards = ['Opt', 'Counterspell', 'Island'].map((name) => card(name))
  const view: OrderPromptView = {
    interactionKey: 1,
    kind: 'order',
    message: 'OrderReq',
    source: { instanceId: ponder.instanceId, name: ponder.name },
    orderCandidates: cards.map((candidate, index) => ({
      instanceId: candidate.instanceId,
      grpId: candidate.grpId,
      name: candidate.name,
      position: index === 0 ? 1 : null,
    })),
    orderContextLabel: 'Order on top (first picked goes first)',
    canSubmit: false,
    waiting: false,
  }
  return {
    ...board({ stack: [ponder] }),
    prompt: { ...view, instruction: orderInstruction(view) },
  }
}
