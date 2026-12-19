import { useState } from 'react'
import type { CardView, PlayerView, TargetCandidate } from '@engine/state/gre-view-types'
import type { DungeonView } from '@engine/state/dungeon-view'
import { cx } from '@shared/react/cx'
import { artCropUrl } from '@shared/cards/scryfall'
import { ManaPool } from './ManaPool'
import type { ZoneViewerSource } from './types'
import styles from './variants/classic/Board.module.css'

export function PlayerPlate({
  player,
  seat,
  label,
  active,
  priority,
  libraryTop,
  resourceNote,
  graveyard,
  exile,
  emblems = [],
  commanders = [],
  dungeon,
  dungeonCard,
  hideCardArt = false,
  target,
  waiting,
  showLifeChange = true,
  onTarget,
  onOpenZone,
  onHover,
}: {
  player: PlayerView | null
  seat: 'self' | 'opponent'
  label: string
  active: boolean
  priority: boolean
  libraryTop?: CardView | null
  resourceNote?: string
  graveyard: CardView[]
  exile: CardView[]
  emblems?: CardView[]
  /** Commanders shown on the plate: the opponent's, whose command zone has no rail. */
  commanders?: CardView[]
  dungeon?: DungeonView | null
  dungeonCard?: CardView | null
  hideCardArt?: boolean
  target?: TargetCandidate
  waiting?: boolean
  showLifeChange?: boolean
  onTarget?: (target: TargetCandidate) => void
  onOpenZone: (title: string, source: ZoneViewerSource) => void
  onHover?: (card: CardView | null) => void
}) {
  const owner = seat === 'self' ? 'Your' : "Opponent's"
  const designations = player?.designations ?? []
  const gained = designations.filter((designation) => designation.gained)
  const progress = designations.filter((designation) => !designation.gained && designation.progress)
  const life = player?.lifeTotal ?? '–'
  const [change, setChange] = useState({ life, delta: 0, showLifeChange })
  if (change.life !== life || change.showLifeChange !== showLifeChange) {
    setChange({
      life,
      showLifeChange,
      delta:
        change.showLifeChange &&
        showLifeChange &&
        typeof life === 'number' &&
        typeof change.life === 'number'
          ? life - change.life
          : 0,
    })
  }
  const lifeDisplay = (
    <span className={styles.lifeReading}>
      <strong key={life} className={styles.lifeTotal} data-life={life}>
        {life}
      </strong>
    </span>
  )
  return (
    <div
      className={cx(styles.playerBox, seat === 'self' ? styles.selfBox : styles.oppBox)}
      data-player={seat}
      data-target={seat}
      data-active={active}
      data-has-priority={priority}
    >
      {(emblems.length > 0 || commanders.length > 0 || dungeon?.name || gained.length > 0) && (
        <div
          className={styles.emblemTiles}
          role="group"
          aria-label={tileGroupLabel(owner, {
            commander: commanders.length > 0,
            designation: gained.length > 0,
            dungeon: Boolean(dungeon?.name),
            emblem: emblems.length > 0,
          })}
        >
          {commanders.map((commander) => (
            <button
              key={commander.instanceId}
              className={styles.emblemTile}
              aria-label={`${owner} commander: ${commander.name}, ${commanderTaxText(commander)}`}
              title={commanderTaxText(commander)}
              data-card={commander.name}
              data-instance-id={commander.instanceId}
              onClick={() => onHover?.(commander)}
              onMouseEnter={() => onHover?.(commander)}
              onMouseLeave={() => onHover?.(null)}
              onFocus={() => onHover?.(commander)}
              onBlur={() => onHover?.(null)}
            >
              <span className={styles.emblemImage}>
                {commander.imageUrl && !hideCardArt && (
                  <img src={artCropUrl(commander.imageUrl)} alt="" />
                )}
              </span>
              {commander.commanderTax ? (
                <span className={styles.commanderTax} aria-hidden="true">
                  +{commander.commanderTax}
                </span>
              ) : null}
              <strong>Commander</strong>
            </button>
          ))}
          {gained.map((designation) => (
            <button
              key={designation.designationType}
              className={styles.emblemTile}
              aria-label={`${owner} designation: ${designation.name}`}
              onClick={() => onHover?.(designation.card)}
              onMouseEnter={() => onHover?.(designation.card)}
              onMouseLeave={(event) => {
                if (!event.currentTarget.matches(':focus')) {
                  onHover?.(null)
                }
              }}
              onFocus={() => onHover?.(designation.card)}
              onBlur={(event) => {
                if (!event.currentTarget.matches(':hover')) {
                  onHover?.(null)
                }
              }}
            >
              <span className={styles.emblemImage}>
                <span className={styles.dungeonMark} aria-hidden="true">
                  {designation.name[0]}
                </span>
              </span>
              <strong>{designation.tileLabel}</strong>
            </button>
          ))}
          {dungeon?.name && (
            <button
              className={styles.emblemTile}
              aria-label={`${owner} dungeon: ${dungeon.name}, ${dungeon.room ?? 'entering'}`}
              onClick={() => onHover?.(dungeonCard ?? null)}
              onMouseEnter={() => onHover?.(dungeonCard ?? null)}
              onMouseLeave={(event) => {
                if (!event.currentTarget.matches(':focus')) {
                  onHover?.(null)
                }
              }}
              onFocus={() => onHover?.(dungeonCard ?? null)}
              onBlur={(event) => {
                if (!event.currentTarget.matches(':hover')) {
                  onHover?.(null)
                }
              }}
            >
              <span className={styles.emblemImage}>
                {dungeon.imageUrl && !hideCardArt ? (
                  <img src={artCropUrl(dungeon.imageUrl)} alt={`${dungeon.name} art`} />
                ) : (
                  <span className={styles.dungeonMark}>D</span>
                )}
              </span>
              <strong>{dungeon.room ?? dungeon.name}</strong>
            </button>
          )}
          {emblems.map((emblem) => (
            <button
              key={emblem.instanceId}
              className={styles.emblemTile}
              aria-label={`${owner} emblem: ${emblem.name}`}
              aria-description={
                emblem.ringAbilities ? `${emblem.ringAbilities} of 4 abilities` : undefined
              }
              data-card={emblem.name}
              data-instance-id={emblem.instanceId}
              onClick={() => onHover?.(emblem)}
              onMouseEnter={() => onHover?.(emblem)}
              onMouseLeave={() => onHover?.(null)}
              onFocus={() => onHover?.(emblem)}
              onBlur={() => onHover?.(null)}
            >
              <span className={styles.emblemImage}>
                {emblem.ringAbilities != null ? (
                  <span className={styles.ringMark} aria-hidden="true">
                    <i className="ms ms-ability-the-ring-tempts-you" />
                    {emblem.ringAbilities}/4
                  </span>
                ) : (
                  emblem.imageUrl &&
                  !hideCardArt && <img src={artCropUrl(emblem.imageUrl)} alt="" />
                )}
              </span>
              <strong>{emblem.ringAbilities != null ? emblem.name : 'Emblem'}</strong>
            </button>
          ))}
        </div>
      )}
      {resourceNote && <span className={styles.resourceNote}>{resourceNote}</span>}
      <div className={styles.playerIdentity}>
        <span className={styles.avatar}>
          {label}
          {/* The change follows the name, so it never covers it whatever its width. */}
          {change.delta !== 0 && (
            <span key={`${life}:${change.delta}`} className={styles.lifeDelta} aria-hidden="true">
              {change.delta > 0 ? '+' : ''}
              {change.delta}
            </span>
          )}
        </span>
        {target && onTarget ? (
          <button
            className={cx(styles.lifeTarget, target.selected && styles.targetSelected)}
            aria-label={`Target ${seat === 'self' ? 'yourself' : 'opponent'}`}
            aria-pressed={target.selected}
            disabled={waiting}
            onClick={() => onTarget(target)}
          >
            {lifeDisplay}
          </button>
        ) : (
          lifeDisplay
        )}
        <span className={styles.playerStatus}>
          {priority ? 'Priority' : active ? 'Active turn' : ''}
        </span>
      </div>
      <ManaPool owner={owner} pool={player?.manaPool} />
      {(player?.counters?.length ?? 0) > 0 && (
        <div className={styles.playerCounters} role="group" aria-label={`${owner} counters`}>
          {player?.counters?.map((counter) => (
            <span key={counter.type}>
              {counter.name} <strong>{counter.count}</strong>
            </span>
          ))}
        </div>
      )}
      {progress.length > 0 && (
        <div
          className={styles.playerCounters}
          role="group"
          aria-label={`${owner} designation progress`}
        >
          {progress.map((designation) => (
            <span
              key={designation.designationType}
              title={`${designation.name} at ${designation.progress!.threshold}`}
            >
              {designation.abilityWord}{' '}
              <strong>
                {designation.progress!.value}/{designation.progress!.threshold}
              </strong>
            </span>
          ))}
        </div>
      )}
      {dungeon && (dungeon.name || dungeon.completed.length > 0) && (
        <div className={styles.dungeonProgress}>
          {dungeon.name && (
            <span>
              {dungeon.name} · {dungeon.room ?? 'Entering'}
            </span>
          )}
          {dungeon.completed.length > 0 && <span>Completed: {dungeon.completed.join(', ')}</span>}
        </div>
      )}
      <div className={styles.zones}>
        {libraryTop ? (
          <button
            className={styles.zone}
            data-zone="library"
            data-owner={seat}
            aria-label={`${owner} library, ${player?.libraryCount ?? 0}: inspect the top card`}
            onClick={() =>
              onOpenZone(
                `Top of ${owner} Library`,
                seat === 'self' ? 'libraryTop' : 'opponentLibraryTop',
              )
            }
            title={`Inspect the top of ${owner.toLowerCase()} library`}
          >
            <span>{player?.libraryCount ?? 0}</span>
            <small>Library</small>
          </button>
        ) : (
          <span
            className={styles.zone}
            data-zone="library"
            data-owner={seat}
            title={`${owner} library`}
          >
            <span>{player?.libraryCount ?? 0}</span>
            <small>Library</small>
          </span>
        )}
        <button
          className={styles.zone}
          data-zone="graveyard"
          data-owner={seat}
          onClick={() =>
            onOpenZone(`${owner} Graveyard`, seat === 'self' ? 'graveyard' : 'opponentGraveyard')
          }
          title={`${owner} graveyard`}
        >
          <span>{graveyard.length}</span>
          <small>Graveyard</small>
        </button>
        <button
          className={styles.zone}
          data-zone="exile"
          data-owner={seat}
          onClick={() => onOpenZone(`${owner} Exile`, seat === 'self' ? 'exile' : 'opponentExile')}
          title={`${owner} exile`}
        >
          <span>{exile.length}</span>
          <small>Exile</small>
        </button>
      </div>
    </div>
  )
}

/** Read from the Commander designation's cost increase, never counted from casts. */
function commanderTaxText(card: CardView): string {
  return card.commanderTax ? `commander tax {${card.commanderTax}}` : 'no commander tax'
}

function tileGroupLabel(owner: string, kinds: Record<string, boolean>): string {
  const shown = Object.keys(kinds).filter((kind) => kinds[kind])
  return `${owner} ${shown.join(' and ')} tiles`
}
