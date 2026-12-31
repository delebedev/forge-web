import { PROMPT_IDS } from '@engine/generated/prompt-catalog'
import {
  IdType,
  OptionContext,
  SelectionContext,
  SelectionListType,
  StaticList,
  type SelectNReq,
} from '@engine/generated/gre'
import { selectionCountRequirement } from '@engine/state/gre-prompt-view'

type SelectionWording = {
  message: string
  outcome?: string
  unit?: string
  detail?: string
  manaValue?: boolean
}

export function selectionWording(
  promptId: number,
  isCost: boolean,
  req: SelectNReq,
  min: number,
  max: number,
  weightMin: number | null,
  fixedLibraryPickDestinations: boolean,
): SelectionWording {
  if (isCost) {
    switch (promptId) {
      case PROMPT_IDS.CHOOSE_OR_COST_PAY_SACRIFICE:
        return {
          message: `Sacrifice ${max === 1 ? 'a permanent' : 'permanents'} to pay the cost`,
          outcome: 'Sacrifice',
          unit: 'permanent',
        }
      case PROMPT_IDS.COLLECT_EVIDENCE_COST:
        return {
          message:
            weightMin == null
              ? 'Collect evidence to pay the cost'
              : `Collect evidence ${weightMin}`,
          outcome: 'Exile cards',
          manaValue: true,
        }
      default:
        return { message: 'Pay costs' }
    }
  }
  switch (promptId) {
    case PROMPT_IDS.SELECT_N_LEGEND_RULE:
      return {
        message: 'Choose the legendary permanent to keep',
        outcome: 'Keep',
        unit: 'permanent',
        detail: 'The others leave the battlefield.',
      }
    case PROMPT_IDS.SELECT_N_SACRIFICE:
      return {
        message: `Choose ${max === 1 ? 'a permanent' : 'permanents'} to sacrifice`,
        outcome: 'Sacrifice',
        unit: 'permanent',
      }
    case PROMPT_IDS.SELECT_N_LIBRARY_PUTBACK:
      return {
        message: `Put ${max === 1 ? 'a card' : 'cards'} into your library`,
        outcome: min > 1 ? 'Order cards' : max === 1 ? 'Put back' : undefined,
        unit: 'card',
        detail: min > 1 ? 'Order them next.' : undefined,
      }
    case PROMPT_IDS.SELECT_N_PUT_ONE_IN_HAND:
    case PROMPT_IDS.SELECT_N_STOCK_UP: {
      const count = promptId === PROMPT_IDS.SELECT_N_PUT_ONE_IN_HAND ? 1 : 2
      if (
        (count === 1 || fixedLibraryPickDestinations) &&
        req.context === SelectionContext.Resolution &&
        req.optionContext === OptionContext.Resolution &&
        req.listType === SelectionListType.Dynamic &&
        req.idType === IdType.InstanceId &&
        req.minSel === count &&
        req.maxSel === count
      ) {
        return {
          message: count === 1 ? 'Choose a card for your hand' : 'Choose 2 cards for your hand',
          outcome: 'Put in hand',
          unit: 'card',
        }
      }
      break
    }
    case PROMPT_IDS.LIBRARY_SPLIT_TO_HAND:
      return {
        message: 'Choose a card for the battlefield',
        outcome: 'Put onto battlefield',
        unit: 'card',
        detail: 'The rest go to your hand.',
      }
  }
  if (
    promptId === PROMPT_IDS.CHOOSE_COLOR ||
    req.staticList === StaticList.Colors ||
    req.staticList === StaticList.CardColors
  ) {
    if (req.staticList === StaticList.CardColors && req.ids?.includes(0)) {
      return { message: 'Choose a color or colorless' }
    }
    return { message: max === 1 ? 'Choose a color' : 'Choose colors', unit: 'color' }
  }
  if (req.context === SelectionContext.Discard) {
    return { message: discardHeading(min, max), outcome: 'Discard', unit: 'card' }
  }
  return { message: 'Choose options' }
}

export function countedInstruction(
  count: number,
  min: number,
  max: number,
  unit: string,
  detail?: string,
) {
  const label = (n: number) => (n === 1 ? unit : unit + 's')
  const progress =
    min === max && max > 0
      ? `${count} of ${max} ${label(max)} selected.`
      : `${count} ${label(count)} selected. ${selectionCountRequirement(min, max)}`
  return detail ? `${progress} ${detail}` : progress
}

/** What a discard asks for, in the words a card would use. */
function discardHeading(min: number, max: number): string {
  if (max <= 1) {
    return min === 0 ? 'Discard up to one card' : 'Discard a card'
  }
  return min === max ? `Discard ${max} cards` : `Discard up to ${max} cards`
}
