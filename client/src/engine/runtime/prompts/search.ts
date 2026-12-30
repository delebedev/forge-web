import { PROMPT_IDS } from '@engine/generated/prompt-catalog'
import { selectionCountInstruction } from '@engine/state/gre-prompt-view'
/**
 * Owns flat and grouped search selection under the shared interaction lifetime.
 * Selection uses offered instance IDs and rechecks current availability at delivery.
 * Grouped responses preserve the original group descriptors, replacing only their
 * selected IDs; supported grouped requests select within one group at a time.
 */
import { searchCandidateView } from '@engine/state/gre-candidates'
import type { SearchPromptView } from '@engine/state/gre-prompt-types'
import { objectIsPhasedOut, requestSource } from '@engine/state/gre-tables'
import { zoneTypeLabel } from '@engine/state/gre-labels'
import { GroupingStyle, ZoneType, type Group, type GREToClientMessage } from '@engine/generated/gre'
import type { PromptContext, PromptResponse, FamilyRequest } from './family'

// A search prompt identifies a broad class. The source can state narrower
// restrictions. Only the supplied ids determine what can be selected.
const searchKinds = new Map<number, string>([
  [PROMPT_IDS.SEARCH_BASIC_LAND, 'basic land'],
  [PROMPT_IDS.SEARCH_CREATURE, 'creature'],
  [PROMPT_IDS.SEARCH_ISLAND, 'Island'],
  [PROMPT_IDS.SEARCH_SWAMP, 'Swamp'],
  [PROMPT_IDS.SEARCH_MOUNTAIN, 'Mountain'],
  [PROMPT_IDS.SEARCH_BASIC_PLAINS, 'basic Plains'],
])

export function searchPrompt(message: GREToClientMessage): FamilyRequest {
  const groupedReq = message.searchFromGroupsReq
  const flatReq = message.searchReq
  const grouped = groupedReq != null
  const req = groupedReq ?? flatReq
  if (!req) {
    return null
  }
  const groups: Group[] = groupedReq?.groups ?? []
  const groupIds = groups.flatMap((group) => (group.ids ?? []).filter((id) => id > 0))
  if (
    grouped &&
    !(
      groupedReq.groupingStyle === GroupingStyle.SingleGroup &&
      groups.length > 0 &&
      new Set(groupIds).size === groupIds.length &&
      groups.every(
        (group) =>
          (group.groupId ?? 0) !== 0 &&
          (group.ids ?? []).length > 0 &&
          (group.ids ?? []).every((id) => id > 0) &&
          (group.maxSelect ?? 0) > 0,
      )
    )
  ) {
    return {
      kind: 'unsupported',
      message: 'This grouped search is not supported yet.',
      diagnostic: 'SearchFromGroupsReq: unsupported group shape',
    }
  }
  const sought = new Set(grouped ? groupIds : (flatReq?.itemsSought ?? []).filter((id) => id > 0))
  const searched = grouped ? groupIds : (flatReq?.itemsToSearch ?? []).filter((id) => id > 0)
  const ids = searched.length ? searched : [...sought]
  const zones = req.zonesToSearch ?? []
  const canFail = (req.allowFailToFind ?? 0) > 0
  const max = Math.max(0, req.maxFind ?? 0)
  const min = Math.max(0, req.minFind ?? 0) || (canFail || !sought.size ? 0 : 1)
  let selected = new Set<number>()
  const groupOf = (id: number) => groups.find((group) => (group.ids ?? []).includes(id))
  const available = (id: number, context: PromptContext) =>
    ids.includes(id) && sought.has(id) && !objectIsPhasedOut(id, context.tables)
  function project(context: PromptContext, interactionKey: number): SearchPromptView {
    const searchCandidates = ids
      .filter((id) => !objectIsPhasedOut(id, context.tables))
      .flatMap((id) => {
        const candidate = searchCandidateView(
          id,
          selected,
          sought,
          context.tables,
          context.cardMeta,
        )
        const group = groupOf(id)
        return candidate
          ? [{ ...candidate, ...(group ? { groupId: group.groupId ?? 0 } : {}) }]
          : []
      })
    const selectedGroup = groups.find((group) => (group.ids ?? []).some((id) => selected.has(id)))
    const groupValid =
      !selectedGroup ||
      (selected.size >= (selectedGroup.minSelect ?? 0) &&
        selected.size <= (selectedGroup.maxSelect ?? 0))

    const owners = zones.map((id) => context.tables.zones.get(id)?.ownerSeatId)
    const knownOwner =
      owners.length && owners.every((owner) => owner != null && owner > 0 && owner === owners[0])
        ? owners[0]
        : undefined
    const owner =
      knownOwner == null ? '' : knownOwner === context.viewerSeatId ? 'your ' : "opponent's "
    const location = searchedZonesText(zones.map((id) => context.tables.zones.get(id)?.type))
    const kind = searchKinds.get(message.prompt?.promptId ?? 0)
    const soughtKind = kind
      ? ' for ' +
        (max === 1 ? (kind === 'Island' ? 'an ' : 'a ') + kind + ' card' : kind + ' cards')
      : ''
    const heading = `Search ${owner}${location}${soughtKind}`
    const view: SearchPromptView = {
      kind: 'search',
      interactionKey,
      message: heading,
      ...requestSource(req?.sourceId, context.tables, context.cardMeta, context.viewerSeatId),
      searchCandidates,
      minSelect: min,
      maxSelect: max || sought.size,
      canFail,
      canSubmit:
        groupValid &&
        selected.size >= min &&
        (max <= 0 || selected.size <= max) &&
        [...selected].every((id) => available(id, context)),
      searchGroups: groups.map((group, index) => ({
        groupId: group.groupId ?? 0,
        label: `Option ${index + 1}`,
        minSelect: Math.max(0, group.minSelect ?? 0),
        maxSelect: Math.max(0, group.maxSelect ?? 0),
        selected: searchCandidates.filter(
          (candidate) => candidate.groupId === (group.groupId ?? 0) && candidate.selected,
        ).length,
      })),
    }
    return { ...view, instruction: searchInstruction({ ...view, waiting: context.waiting }) }
  }
  function response(chosen: Set<number>): PromptResponse {
    return grouped
      ? {
          type: 'SearchFromGroupsResp_097b',
          payload: {
            searchFromGroupsResp: {
              groups: groups.flatMap((group) => {
                const ids = (group.ids ?? []).filter((id) => chosen.has(id))
                return ids.length ? [{ ...group, ids }] : []
              }),
            },
          },
        }
      : { type: 'SearchResp_097b', payload: { searchResp: { itemsFound: [...chosen] } } }
  }
  return {
    kind: 'search',
    project,
    bind(view, scope) {
      if (view.kind !== 'search') {
        return null
      }
      return {
        kind: 'search',
        view,
        controls: scope && {
          toggle: (id) =>
            scope.edit(() => {
              if (!available(id, scope.context())) {
                return false
              }
              const updated = new Set(selected)
              if (updated.has(id)) {
                updated.delete(id)
              } else {
                const group = groupOf(id)
                if (group) {
                  const members = new Set(group.ids ?? [])
                  for (const selectedId of updated) {
                    if (!members.has(selectedId)) {
                      updated.delete(selectedId)
                    }
                  }
                  if (updated.size >= (group.maxSelect ?? 0)) {
                    return false
                  }
                }
                if (max <= 1) {
                  updated.clear()
                }
                if (max > 0 && updated.size >= max) {
                  return false
                }
                updated.add(id)
              }
              selected = updated
              return true
            }),
          submit: () =>
            scope.submit(() =>
              project(scope.context(), view.interactionKey).canSubmit ? response(selected) : null,
            ),
          fail: () => scope.submit(() => (canFail ? response(new Set()) : null)),
        },
      }
    },
  }
}

/** Searchable zones in the order card text names them ("graveyard, hand and library"). */
const SEARCHED_ZONE_ORDER: ZoneType[] = [
  ZoneType.Graveyard,
  ZoneType.Hand,
  ZoneType.Library,
  ZoneType.Exile,
  ZoneType.Sideboard,
]

/** Every searched zone the request names; a request naming none reads as a library search. */
function searchedZonesText(zoneTypes: readonly (number | undefined)[]): string {
  const names = SEARCHED_ZONE_ORDER.filter((type) => zoneTypes.includes(type)).map((type) =>
    zoneTypeLabel(type).toLowerCase(),
  )
  if (names.length <= 1) {
    return names[0] ?? 'library'
  }
  return `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
}

export function searchInstruction(prompt: SearchPromptView): string {
  return `${selectionCountInstruction((prompt.searchCandidates ?? []).filter((candidate) => candidate.selected).length, prompt.minSelect, prompt.maxSelect)} Unavailable cards cannot be chosen.`
}
