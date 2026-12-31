import { useRef, useState } from 'react'
import type { PromptBinding } from '@engine/runtime/prompts/family'
import { ZoneType, SubZoneType, GroupingContext } from '@engine/generated/gre'
import type { CardView, GroupSpecCandidate } from '@engine/state/gre-view-types'
import { selectionCountInstruction, promptHeading } from '@engine/state/gre-prompt-view'
import {
  choiceIdentityId,
  ObjectIdentity,
  objectIdentityProps,
} from '@features/match/prompts/ChoiceLabel'
import { ComposedCardBody } from '@shared/cards/ComposedCardBody'
import { matchesCardName } from '@shared/cards/card-search'
import { StackFace } from './stack-panel'
import type { Scene } from './projection'
import { Decision } from './decision'
import { card, type Card } from './cards'

const FILTER_THRESHOLD = 8
const MAX_SEARCH_ROW_CARDS = 6

type PickBinding = Extract<
  PromptBinding,
  { kind: 'group' | 'selectN' | 'order' | 'search' | 'targets' }
>
type Pick = {
  instanceId: number
  grpId?: number
  zoneType?: number
  name: string
  selected?: boolean
  sought?: boolean
  position?: number | null
  groupId?: number
  selectedGroup?: number
  staticChoice?: boolean
  weight?: number
  outcome?: string
  targetIndex?: number
}

function destination(g: GroupSpecCandidate) {
  if (g.zoneType === ZoneType.Library) {
    if (g.subZoneType === SubZoneType.Top) {
      return 'Top of library'
    }
    if (g.subZoneType === SubZoneType.Bottom) {
      return 'Bottom of library'
    }
  }
  return g.label
}

// The engine owns the partition. A drag only previews a move until release.
// Keep the same card mounted so a tap or a drag can move it in either direction.
function Placement({
  face,
  places,
  selected,
  move,
  inspect,
}: {
  face: Card
  places: GroupSpecCandidate[]
  selected: number
  move: (index: number) => void
  inspect: (face: Card) => void
}) {
  const drag = useRef<{ start: number; moved: boolean } | null>(null)
  const suppressClick = useRef(false)
  const right = places[1].index === selected
  return (
    <div className="placement" data-right={right} data-instance-id={face.id} data-card={face.name}>
      {places.map((g) => (
        <button
          key={g.index}
          data-group-index={g.index}
          data-group-zone-type={g.zoneType}
          data-group-sub-zone-type={g.subZoneType}
          className="place"
          aria-pressed={selected === g.index}
          onClick={() => move(g.index)}
        >
          {destination(g)}
        </button>
      ))}
      <button
        className="placed"
        aria-label={'Inspect ' + face.name}
        onPointerDown={(e) => {
          if (!e.isPrimary || e.button !== 0) {
            return
          }
          suppressClick.current = false
          drag.current = { start: e.clientX, moved: false }
          e.currentTarget.setPointerCapture(e.pointerId)
        }}
        onPointerMove={(e) => {
          const d = drag.current
          if (!d || !e.isPrimary) {
            return
          }
          const distance = e.clientX - d.start
          if (!d.moved && Math.abs(distance) < 6) {
            return
          }
          d.moved = true
          e.currentTarget.style.transition = 'none'
          e.currentTarget.style.translate = 'calc(var(--slot) + ' + distance + 'px)'
        }}
        onPointerCancel={(e) => {
          drag.current = null
          e.currentTarget.style.transition = ''
          e.currentTarget.style.translate = ''
        }}
        onPointerUp={(e) => {
          if (!e.isPrimary) {
            return
          }
          suppressClick.current = !!drag.current?.moved
          drag.current = null
          e.currentTarget.style.transition = ''
          e.currentTarget.style.translate = ''
          if (!suppressClick.current) {
            return
          }
          const bounds = e.currentTarget.parentElement!.getBoundingClientRect()
          if (
            e.clientX >= bounds.left &&
            e.clientX <= bounds.right &&
            e.clientY >= bounds.top &&
            e.clientY <= bounds.bottom
          ) {
            move(places[Number(e.clientX > bounds.left + bounds.width / 2)].index)
          }
        }}
        onClick={(e) => {
          if (!e.detail || !suppressClick.current) {
            inspect(face)
          }
        }}
      >
        <ComposedCardBody card={face.face} showFaceRules />
      </button>
    </div>
  )
}

export function Choices({
  binding: b,
  context,
  cards,
  inspect,
  notice,
  source: proposedSource,
  stack = [],
}: {
  binding: PickBinding
  context?: GroupingContext
  cards: CardView[]
  inspect: (c: Card) => void
  notice?: string
  source?: string
  stack?: Scene['stack']
}) {
  const [query, setQuery] = useState('')
  const [all, setAll] = useState(false)
  const { view } = b
  // Pending triggers have separate sources. The stack top may be unrelated.
  const orderingTriggers = b.kind === 'selectN' && b.view.automaticAction
  const source = orderingTriggers ? undefined : (proposedSource ?? view.source?.name)
  const sourceId = orderingTriggers ? undefined : view.source?.instanceId
  const entry = sourceId && stack.find((s) => s.id === (view.sourceAbilityId ?? sourceId))
  const model = sourceId && cards.find((c) => c.instanceId === sourceId)
  const origin = entry ? entry.source : model ? card(model) : undefined
  const reference = origin && !origin.view.faceDown && (
    <button
      type="button"
      className="decision-source"
      aria-label={'Inspect source ' + origin.name}
      onClick={() => inspect(origin)}
    >
      <span className="decision-face">
        {entry ? (
          <StackFace entry={entry} />
        ) : (
          <ComposedCardBody card={origin.face} showFaceRules />
        )}
      </span>
      <span>
        {entry ? entry.owner + ' · ' : ''}
        {origin.name}
      </span>
    </button>
  )
  const search = b.kind === 'search' ? b.view : undefined
  const group = b.kind === 'group' ? b.view : undefined
  const rows: Pick[] =
    b.kind === 'search'
      ? b.view.searchCandidates
      : b.kind === 'group'
        ? b.view.groupCandidates
        : b.kind === 'order'
          ? b.view.orderCandidates
          : b.kind === 'targets'
            ? b.view.candidates.map((c, targetIndex) => ({
                instanceId: c.targetInstanceId,
                name: c.name,
                selected: c.selected,
                targetIndex,
                staticChoice: !!c.isPlayer,
              }))
            : b.view.selectNCandidates
  const chosen = rows.filter((c) => c.selected || c.position != null).length
  const outcome =
    rows.find((c) => c.selected)?.outcome ?? (b.kind === 'selectN' ? b.view.submitLabel : undefined)
  const unit = b.kind === 'selectN' ? b.view.weightUnit : undefined
  const textChoices = rows.every((c) => c.staticChoice && c.name.trim())
  const hasOthers = rows.some((c) => c.sought === false)
  const results = hasOthers && !all ? rows.filter((c) => c.sought !== false) : rows
  const visible = results.filter(
    (c) => (!textChoices && c.selected) || matchesCardName(c.name, query),
  )
  // The text filter should not turn a large result list into a compact row.
  const smallFlatSearch =
    search?.searchGroups.length === 0 && results.length <= MAX_SEARCH_ROW_CARDS
  const cardRow =
    !textChoices &&
    visible.length >= 3 &&
    (b.kind === 'selectN' || b.kind === 'order' || smallFlatSearch)
  // Partition the display only. Selection and responses use the original IDs.
  if (search && all) {
    visible.sort((a, b) => Number(b.sought) - Number(a.sought))
  }
  const faces = new Map(cards.map((c) => [c.instanceId, c]))
  const single = group && rows.length === 1 && group.groupSpecs.length === 2
  const top =
    single &&
    group.groupSpecs.find(
      (g) => g.zoneType === ZoneType.Library && g.subZoneType === SubZoneType.Top,
    )
  const other = top && group.groupSpecs.find((g) => g !== top)
  const shown = top && faces.get(rows[0].instanceId)
  const placement = top && other && shown && b.kind === 'group' && (
    <Placement
      face={card(shown)}
      places={[other, top]}
      selected={group.groupCandidates[0].selectedGroup}
      move={(index) => b.controls?.move(shown.instanceId, index)}
      inspect={inspect}
    />
  )
  const numeric =
    b.kind === 'selectN' &&
    rows.length > 0 &&
    rows.every((c) => c.staticChoice && /^\d+$/.test(c.name))
  const action =
    context === GroupingContext.Scry
      ? 'Scry'
      : context === GroupingContext.Surveil
        ? 'Surveil'
        : undefined
  const heading =
    action ?? (numeric ? 'Choose an amount' : single ? 'Where should it go?' : promptHeading(view))
  const detail =
    b.kind === 'order'
      ? b.view.orderContextLabel
      : placement
        ? 'Tap a destination or drag the card.'
        : single
          ? ''
          : search
            ? selectionCountInstruction(chosen, search.minSelect, search.maxSelect)
            : b.kind === 'group'
              ? b.view.groupSpecs
                  .map((g) => destination(g) + ' ' + g.count + '/' + g.upperBound)
                  .join(' · ')
              : view.instruction
  const empty = b.kind === 'selectN' && b.view.minSelect === 0 && !chosen
  const skip = b.kind === 'search' && b.view.canFail && !chosen
  const label =
    b.kind === 'selectN' && b.view.payingCost
      ? (outcome ?? 'Pay cost')
      : empty
        ? (b.view.declineLabel ?? 'Choose none')
        : b.kind === 'order'
          ? 'Confirm order'
          : (outcome ?? (chosen ? 'Confirm (' + chosen + ')' : 'Done'))
  function toggle({ instanceId: id, targetIndex }: Pick) {
    if (b.kind === 'targets') {
      if (targetIndex != null) {
        void b.controls?.choose(b.view.candidates[targetIndex])
      }
      return
    }
    if (b.kind === 'selectN') {
      const candidate = b.view.selectNCandidates.find((c) => c.instanceId === id)
      if (candidate) {
        b.controls?.toggle(candidate)
      }
    } else if (b.kind !== 'group') {
      b.controls?.toggle(id)
    }
  }
  function option(c: Pick) {
    const id = c.instanceId
    const model = c.staticChoice ? undefined : faces.get(id)
    const face = model && card(model)
    const identity = choiceIdentityId(b.view.interactionKey, 'pick-' + (c.targetIndex ?? id))
    const selected = c.position != null || !!c.selected
    const title = [
      c.name,
      c.outcome,
      b.kind === 'targets' && c.targetIndex != null && (b.view.targetGroups?.length ?? 0) > 1
        ? 'Selection ' + b.view.candidates[c.targetIndex].targetIdx
        : '',

      c.weight != null && (unit || c.weight !== 1) ? c.weight + ' ' + (unit ?? 'toward total') : '',
    ]
      .filter(Boolean)
      .join(' · ')
    return (
      <div
        key={c.targetIndex ?? id}
        className="pick"
        data-instance-id={group ? id : undefined}
        data-card={group ? c.name : undefined}
      >
        <button
          className="pick-face"
          data-instance-id={group || c.staticChoice ? undefined : id}
          data-target-index={
            b.kind === 'targets' && c.targetIndex != null
              ? b.view.candidates[c.targetIndex].targetIdx
              : undefined
          }
          data-choice-id={b.kind === 'selectN' ? id : undefined}
          data-grp-id={c.grpId || undefined}
          data-zone-type={c.zoneType || undefined}
          {...objectIdentityProps(model, identity)}
          aria-label={group ? 'Inspect ' + title : title}
          aria-pressed={group ? undefined : selected}
          disabled={c.sought === false || (!!group && !face)}
          onClick={() => (group && face ? inspect(face) : toggle(c))}
        >
          {face ? <ComposedCardBody card={face.face} showFaceRules /> : title}
          <ObjectIdentity card={model} id={identity} described />
          {selected && <b>{c.position ?? '✓'}</b>}
        </button>
        {face && !group && (
          <button
            className="pick-read"
            aria-label={'Inspect ' + title}
            onClick={() => inspect(face)}
          >
            {title}
            <svg>
              <use href="#i-search" />
            </svg>
          </button>
        )}
        {group?.groupSpecs.map((g) => (
          <button
            key={g.index}
            data-group-index={g.index}
            data-group-zone-type={g.zoneType}
            data-group-sub-zone-type={g.subZoneType}
            className="pick-move"
            aria-pressed={g.index === c.selectedGroup}
            onClick={() => b.kind === 'group' && b.controls?.move(id, g.index)}
          >
            {destination(g)}
          </button>
        ))}
      </div>
    )
  }
  const groups = search?.searchGroups.length ? search.searchGroups : [undefined]
  return (
    <Decision
      besideBoard={b.kind === 'selectN' && textChoices && rows.length <= FILTER_THRESHOLD}
      family={b.kind}
      kind={b.kind}
      heading={heading}
      source={source}
      reference={reference}
      notice={notice}
      hint={[source && !heading.includes(source) ? source : '', detail].filter(Boolean).join(' · ')}
      disabled={!b.controls || !!view.waiting}
      cancel={
        (b.kind === 'selectN' || b.kind === 'targets') && b.view.canCancel
          ? () => void b.controls?.cancel()
          : undefined
      }
      actions={
        <>
          {b.kind === 'selectN' && b.view.automaticAction && (
            <button
              disabled={!b.controls?.automatic}
              onClick={() => void b.controls?.automatic?.()}
            >
              {b.view.automaticAction}
            </button>
          )}
          {skip ? (
            <button onClick={() => void b.controls?.fail()}>Fail to find</button>
          ) : (
            <button
              className="cast-submit"
              data-selection-submit={b.kind === 'selectN' ? '' : undefined}
              disabled={!view.canSubmit}
              onClick={() => void b.controls?.submit()}
            >
              {label}
            </button>
          )}
        </>
      }
    >
      {placement || (
        <>
          {(rows.length > FILTER_THRESHOLD || hasOthers) && (
            <div className="pick-filter">
              {rows.length > FILTER_THRESHOLD && (
                <input
                  type="search"
                  aria-label={textChoices ? 'Filter choices' : 'Filter by card name'}
                  placeholder={textChoices ? 'Filter choices' : 'Card name'}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              )}
              {query && <button onClick={() => setQuery('')}>Clear filter</button>}
              {hasOthers && (
                <button aria-pressed={all} onClick={() => setAll(!all)}>
                  {all ? 'Eligible only' : 'Show all'}
                </button>
              )}
            </div>
          )}
          <div className="pick-scroll">
            {!visible.length && (
              <p role="status">
                {textChoices && query
                  ? 'No matching choices. Clear the filter to see all choices.'
                  : query
                    ? 'No matching cards'
                    : 'No eligible cards'}
              </p>
            )}
            {groups.map((g) => (
              <section key={g?.groupId ?? 0}>
                {g?.label && (
                  <p>
                    {g.label} · {g.selected}/{g.maxSelect}
                  </p>
                )}
                <div
                  className="pick-list"
                  data-text={textChoices || undefined}
                  data-card-row={cardRow || undefined}
                  data-count={visible.length}
                >
                  {visible.filter((c) => !g || g.groupId === c.groupId).map(option)}
                </div>
              </section>
            ))}
          </div>
        </>
      )}
    </Decision>
  )
}
