/**
 * Owns a complete partition of the offered IDs, initially assigned to group zero.
 * Bounds govern submission rather than intermediate moves so players can rebalance
 * piles. Responses preserve request group order and destination descriptors.
 */
import { groupCandidateView, groupSpecView } from '@engine/state/gre-candidates'
import type { GroupPromptView } from '@engine/state/gre-prompt-types'
import {
  GroupingContext,
  GroupType,
  SubZoneType,
  ZoneType,
  type GREToClientMessage,
  type GroupSpecification,
} from '@engine/generated/gre'
import { requestSource } from '@engine/state/gre-tables'
import type { PromptContext, PromptFamily, PromptResponse } from './family'

export function groupPrompt(message: GREToClientMessage): PromptFamily | null {
  const req = message.groupReq
  if (!req) {
    return null
  }
  const grouping = req.context
  const ids = req.instanceIds ?? []
  const groupType = req.groupType ?? 0
  const specs: GroupSpecification[] = req.groupSpecs ?? []
  const offered = new Set(ids)
  const selected = new Map(ids.map((id) => [id, 0]))
  // Separating cards into piles: the groups have no destination zone (Fact or Fiction).
  const piles = groupType === GroupType.Arbitrary && specs.every((spec) => !spec.zoneType)
  const anyFacedown = specs.some((spec) => spec.isFacedown === true)
  // The London mulligan's keep: the hand group and the library-bottom group the engine sized.
  const bottom =
    req.context === GroupingContext.LondonMulligan ? specs.findIndex(isLibraryBottom) : -1
  const validGroup = (index: number) =>
    Number.isInteger(index) && index >= 0 && index < specs.length
  function valid(): boolean {
    return (
      specs.length > 0 &&
      offered.size === ids.length &&
      ids.every((id) => Number.isInteger(id) && id > 0 && validGroup(selected.get(id)!)) &&
      selected.size === offered.size &&
      specs.every((spec, index) => {
        const count = ids.filter((id) => selected.get(id) === index).length
        return count >= (spec.lowerBound ?? 0) && count <= (spec.upperBound ?? 0)
      })
    )
  }
  function project(context: PromptContext, interactionKey: number): GroupPromptView {
    const view: GroupPromptView = {
      kind: 'group',
      interactionKey,
      ...(grouping != null && { context: grouping }),
      ...requestSource(req?.sourceId, context.tables, context.cardMeta, context.viewerSeatId),
      message: piles
        ? specs.length === 2
          ? 'Separate into two piles'
          : 'Separate into piles'
        : bottom >= 0
          ? bottomHeading(specs[bottom]!.lowerBound ?? 0)
          : 'GroupReq',
      groupCandidates: ids.flatMap((id) => {
        const candidate = groupCandidateView(id, selected, context.tables, context.cardMeta)
        return candidate ? [candidate] : []
      }),
      groupSpecs: specs.map((spec, index) => {
        const view = groupSpecView(
          spec,
          index,
          ids.filter((id) => selected.get(id) === index).length,
        )
        return piles
          ? { ...view, label: pileLabel(spec, index, anyFacedown) }
          : bottom >= 0
            ? { ...view, label: index === bottom ? 'Bottom of library' : 'Keep' }
            : view
      }),
      canSubmit: valid(),
      ...(piles && { piles: true as const }),
      ...(bottom >= 0 && { mulliganBottom: bottom }),
    }
    return { ...view, instruction: groupInstruction({ ...view, waiting: context.waiting }) }
  }
  function response(): PromptResponse | null {
    if (!valid()) {
      return null
    }
    return {
      type: 'GroupResp_097b',
      payload: {
        groupResp: {
          groupType,
          groups: specs.map((spec, index) => ({
            ids: ids.filter((id) => selected.get(id) === index),
            groupId: index,
            zoneType: spec.zoneType ?? 0,
            subZoneType: spec.subZoneType ?? 0,
            minSelect: spec.lowerBound ?? 0,
            maxSelect: spec.upperBound ?? 0,
            isFacedown: spec.isFacedown === true,
          })),
        },
      },
    }
  }
  return {
    kind: 'group',
    project,
    bind(view, scope) {
      if (view.kind !== 'group') {
        return null
      }
      return {
        kind: 'group',
        view,
        controls: scope && {
          move: (id, index) =>
            scope.edit(() => {
              if (!offered.has(id) || !validGroup(index) || selected.get(id) === index) {
                return false
              }
              selected.set(id, index)
              return true
            }),
          submit: () => scope.submit(response),
        },
      }
    },
  }
}

function pileLabel(spec: GroupSpecification, index: number, anyFacedown: boolean): string {
  if (anyFacedown) {
    return spec.isFacedown === true ? 'Face-down pile' : 'Face-up pile'
  }
  return `Pile ${index + 1}`
}

function isLibraryBottom(spec: GroupSpecification): boolean {
  return spec.zoneType === ZoneType.Library && spec.subZoneType === SubZoneType.Bottom
}

const cards = (count: number) => `${count} card${count === 1 ? '' : 's'}`

function bottomHeading(count: number): string {
  return `Put ${cards(count)} on the bottom`
}

export function groupInstruction(prompt: GroupPromptView): string {
  const bottom = prompt.mulliganBottom == null ? null : prompt.groupSpecs[prompt.mulliganBottom]
  if (bottom) {
    const missing = bottom.lowerBound - bottom.count
    return missing > 0
      ? `Choose ${missing === bottom.lowerBound ? cards(missing) : `${missing} more`} from your hand to put on the bottom of your library. You keep the rest.`
      : missing < 0
        ? `Too many chosen: move ${cards(-missing)} back to Keep.`
        : `Ready: ${cards(bottom.lowerBound)} go${bottom.lowerBound === 1 ? 'es' : ''} to the bottom of your library.`
  }
  return prompt.piles
    ? 'Move each card to a pile.'
    : 'Move each card to a destination. Each destination shows its allowed range.'
}
