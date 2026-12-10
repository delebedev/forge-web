import { useState } from 'react'
import type { BoardSnapshot } from '@engine/runtime/snapshot'
import { legalActionKey, type CardView, type LegalAction } from '@engine/state/gre-view-types'
import { ActionType, ZoneType } from '@engine/generated/gre'
import { Card } from '../../../shared/cards/Card'
import styles from './NonHandActionRail.module.css'

export type NonHandActionEntry = {
  card: CardView
  zone: 'Graveyard' | 'Exile' | 'Command zone' | 'Library top' | 'Opponent hand'
  zoneType: number
  actions: LegalAction[]
}

function displayActionLabel(action: LegalAction): string {
  return `${action.label}${action.manaCost ? ` · Cost ${action.manaCost}` : ''}`
}

/** The visible label under the card: the card already names itself, so a
 * costed cast, play or activation shows only its verb and cost, wrapping
 * instead of cutting off. The full label stays the accessible name and title. */
function shortActionLabel(action: LegalAction): string | null {
  const verb =
    action.actionType === ActionType.Activate
      ? 'Activate'
      : action.actionType === ActionType.Play || action.actionType === ActionType.PlayMdfc
        ? 'Play'
        : CAST_ACTIONS.has(action.actionType)
          ? 'Cast'
          : null
  return verb && action.manaCost ? `${verb} ${action.manaCost}` : null
}

const CAST_ACTIONS = new Set<ActionType>([
  ActionType.Cast,
  ActionType.CastLeft,
  ActionType.CastRight,
  ActionType.CastAdventure,
  ActionType.CastMdfc,
  ActionType.CastPrototype,
  ActionType.CastLeftRoom,
  ActionType.CastRightRoom,
  ActionType.CastOmen,
])

function entryKey(entry: NonHandActionEntry): string {
  return `${entry.zoneType}:${entry.card.instanceId}:${entry.card.grpId}`
}

type NonHandActionBoard = Pick<BoardSnapshot, 'nonHandActionCards'> & {
  commandZone?: CardView[]
}

function zoneLabel(zoneType: number): NonHandActionEntry['zone'] | null {
  return zoneType === ZoneType.Graveyard
    ? 'Graveyard'
    : zoneType === ZoneType.Exile
      ? 'Exile'
      : zoneType === ZoneType.Command
        ? 'Command zone'
        : zoneType === ZoneType.Library
          ? 'Library top'
          : zoneType === ZoneType.Hand
            ? 'Opponent hand'
            : null
}

export function nonHandActionEntries(board: NonHandActionBoard): NonHandActionEntry[] {
  const entries = new Map<string, NonHandActionEntry>()
  const commandZone = board.commandZone ?? []
  for (const card of commandZone) {
    entries.set(entryKey({ card, zone: 'Command zone', zoneType: ZoneType.Command, actions: [] }), {
      card,
      zone: 'Command zone',
      zoneType: ZoneType.Command,
      actions: [],
    })
  }

  for (const { action, card } of board.nonHandActionCards) {
    const zone = zoneLabel(action.zoneType)
    if (!zone) {
      continue
    }
    const key = entryKey({ card, zone, zoneType: action.zoneType, actions: [] })
    const entry = entries.get(key)
    if (entry) {
      entry.actions.push(action)
    } else {
      entries.set(key, { card, zone, zoneType: action.zoneType, actions: [action] })
    }
  }
  return [...entries.values()]
}

export function NonHandActionRail({
  entries,
  disabled,
  onAction,
  onHover,
}: {
  entries: NonHandActionEntry[]
  disabled: boolean
  onAction: (action: LegalAction) => void
  onHover: (card: CardView | null) => void
}) {
  const [choosing, setChoosing] = useState<string | null>(null)
  if (entries.length === 0) {
    return null
  }

  const chosenEntry = entries.find((entry) => entryKey(entry) === choosing)
  const availableCount = entries.filter((entry) => entry.actions.length > 0).length

  function choose(action: LegalAction) {
    setChoosing(null)
    onAction(action)
  }

  return (
    <section className={styles.rail} aria-label="Cards outside your hand">
      <span className={styles.railLabel}>
        Available <b>{availableCount}</b>
      </span>
      <div
        className={styles.cards}
        tabIndex={0}
        aria-label={`${entries.length} cards outside your hand; scroll for more`}
      >
        {entries.map((entry) => {
          const onlyAction = entry.actions.length === 1 ? entry.actions[0]! : null
          const key = entryKey(entry)
          const menuOpen = choosing === key
          const actionLabel =
            (onlyAction ? displayActionLabel(onlyAction) : null) ??
            (entry.actions.length > 1
              ? `Choose action for ${entry.card.name} from ${entry.zone.toLowerCase()}`
              : `${entry.card.name} from ${entry.zone.toLowerCase()}`)
          const actionable = !disabled && entry.actions.length > 0
          const tax = entry.card.commanderTax ?? 0
          const shortLabel = onlyAction
            ? shortActionLabel(onlyAction)
            : entry.actions.length > 1
              ? 'Choose'
              : 'Not castable'
          return (
            <div
              className={styles.entry}
              key={key}
              data-non-hand-action="true"
              data-source-zone={entry.zoneType}
            >
              <span className={styles.zone}>
                {entry.zone === 'Graveyard'
                  ? 'GY'
                  : entry.zone === 'Exile'
                    ? 'EX'
                    : entry.zone === 'Library top'
                      ? 'TOP'
                      : entry.zone === 'Opponent hand'
                        ? 'OPP'
                        : 'CMD'}
                {tax > 0 && (
                  <b className={styles.tax} title={`Commander tax {${tax}}`}>
                    +{tax}
                  </b>
                )}
              </span>
              <Card
                card={entry.card}
                variant="mini"
                actionChrome
                actions={entry.actions}
                disabled={!actionable}
                selectable={actionable}
                ariaLabel={actionLabel}
                onClick={() => {
                  if (onlyAction) {
                    choose(onlyAction)
                  } else if (entry.actions.length > 1) {
                    setChoosing(menuOpen ? null : key)
                  }
                }}
                onHover={onHover}
              />
              <span
                className={shortLabel ? styles.shortActionLabel : styles.actionLabel}
                title={actionLabel}
              >
                {shortLabel ?? displayActionLabel(onlyAction!)}
              </span>
            </div>
          )
        })}
      </div>
      {chosenEntry && (
        <div className={styles.menu} aria-label={`${chosenEntry.card.name} actions`}>
          {chosenEntry.actions.map((action) => (
            <button
              type="button"
              key={legalActionKey(action)}
              data-action-key={legalActionKey(action)}
              data-action-type={action.actionType}
              data-alternative-cost={action.hasAlternativeCost ? 'true' : 'false'}
              data-ability-grp-id={action.abilityGrpId || undefined}
              data-source-zone={action.zoneType}
              disabled={disabled}
              onClick={() => choose(action)}
            >
              {displayActionLabel(action)}
            </button>
          ))}
        </div>
      )}
    </section>
  )
}
