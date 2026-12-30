import type { NumericPromptView } from '@engine/state/gre-prompt-types'
/**
 * Owns the numeric draft and legal stepping within the offered request constraints.
 * Response encoding preserves protobuf's default-zero empty body; interaction
 * freshness and delivery remain with the shared family scope.
 */
import {
  NumericInputType,
  type GREToClientMessage,
  type NumericInputReq,
} from '@engine/generated/gre'
import { distributedUnit } from '@engine/state/ability-text'
import { requestSource } from '@engine/state/gre-tables'
import type { PromptFamily } from './family'
import { promptAbilityText } from './targeting'

function allowed(req: NumericInputReq, value: number): boolean {
  return (
    value >= (req.minValue ?? 0) &&
    value <= (req.maxValue ?? 0) &&
    !(req.disallowedValues ?? []).includes(value) &&
    !(req.disallowEven === true && value % 2 === 0) &&
    !(req.disallowOdd === true && value % 2 !== 0)
  )
}

function next(req: NumericInputReq, current: number, direction: -1 | 1): number | null {
  if (req.disallowEven === true && req.disallowOdd === true) {
    return null
  }
  const step = Math.max(1, req.stepSize ?? 0) * direction
  for (
    let value = current + step;
    value >= (req.minValue ?? 0) && value <= (req.maxValue ?? 0);
    value += step
  ) {
    if (allowed(req, value)) {
      return value
    }
  }
  return null
}

/**
 * The number of what the asking ability divides, for which the engine only asks "How many?". Otherwise
 * the engine's instruction names an amount, and this is an X or an amount for the source without one.
 */
function numericLabel(req: NumericInputReq, source: string, unit: string | undefined): string {
  const what = unit
    ? 'the number of ' + unit
    : req.numericInputType === NumericInputType.ChooseAnyAmount
      ? 'an amount'
      : 'X'
  return source ? `Choose ${what} for ${source}` : `Choose ${what}`
}

export function numericPrompt(message: GREToClientMessage): PromptFamily | null {
  const req = message.numericInputReq
  if (
    !req ||
    (req.numericInputType !== NumericInputType.ChooseX &&
      req.numericInputType !== NumericInputType.ChooseAnyAmount)
  ) {
    return null
  }
  const instruction = message.prompt?.parameters?.find(
    (parameter) => parameter.parameterName === 'instruction',
  )?.stringValue
  const isAmount = req.numericInputType === NumericInputType.ChooseAnyAmount
  const min = req.minValue ?? 0
  let value = allowed(req, min) ? min : (next(req, min, 1) ?? min)
  return {
    kind: 'numericInput',
    project(context, interactionKey) {
      const { tables, cardMeta } = context

      const sourceId = req.sourceId ?? 0
      const origin = requestSource(sourceId, tables, cardMeta, context.viewerSeatId)
      const source = origin.source?.name ?? ''
      // Only an ability object names what it counts; a card source keeps X.
      const unit = distributedUnit(promptAbilityText(context, sourceId))

      const view: NumericPromptView = {
        kind: 'numericInput',
        ...origin,
        interactionKey,
        message: (isAmount && !unit ? instruction : undefined) ?? numericLabel(req, source, unit),
        numericValue: value,
        numericMin: min,
        numericMax: req.maxValue ?? 0,
        numericStep: Math.max(1, req.stepSize ?? 0),
        ...(isAmount && { numericAmount: true }),
        ...(unit && { unit }),
        decrementEnabled: next(req, value, -1) != null,
        incrementEnabled: next(req, value, 1) != null,
        canSubmit: allowed(req, value),
      }
      return {
        ...view,
        instruction: numericInstruction(
          { ...view, waiting: context.waiting },
          isAmount ? undefined : instruction,
        ),
      }
    },
    bind(view, scope) {
      if (view.kind !== 'numericInput') {
        return null
      }
      return {
        kind: 'numericInput',
        view,
        controls: scope && {
          adjust: (direction) =>
            scope.edit(() => {
              const updated = next(req, value, direction)
              if (updated == null || updated === value) {
                return false
              }
              value = updated
              return true
            }),
          submit: () =>
            scope.submit(() =>
              allowed(req, value)
                ? {
                    type: 'NumericInputResp_097b',
                    payload: { numericInputResp: value === 0 ? {} : { numericInputValue: value } },
                  }
                : null,
            ),
        },
      }
    },
  }
}

export function numericInstruction(prompt: NumericPromptView, detail?: string): string {
  if (prompt.waiting) {
    return prompt.unit
      ? 'Waiting for the game to confirm the number.'
      : prompt.numericAmount
        ? 'Waiting for the game to confirm the amount.'
        : 'Waiting for the game to confirm X.'
  }
  const upperBound = prompt.numericMax === 2_147_483_647 ? 'or more' : `to ${prompt.numericMax}`
  if (prompt.unit) {
    return `Choose from ${prompt.numericMin} ${upperBound} ${prompt.unit}. Use minus and plus to change the number.`
  }
  const what = prompt.numericAmount ? 'an amount' : 'X'
  const explanation = detail ? ` ${detail}` : ''
  return `Choose ${what} from ${prompt.numericMin} ${upperBound}.${explanation} Use minus and plus to change the amount.`
}
