import { useState } from 'react'
import type { DraftCard, SealedSet } from '@shared/api/contracts'
import { CatalogCardReading } from '@shared/cards/CardReading'
import { catalogCardView } from '@shared/cards/catalog-card-view'
import { useCatalogReading } from '@shared/cards/useCatalogReading'
import { DraftPackArea } from './DraftPackArea'
import { DraftPoolSidebar } from './DraftPoolSidebar'
import { setArt } from '../draft-art'
import styles from './DraftPicking.module.css'

const RARITY_ORDER: Record<string, number> = {
  mythic: 0,
  mythicrare: 0,
  'mythic rare': 0,
  rare: 1,
  uncommon: 2,
  common: 3,
}

const COLOR_ORDER: Record<string, number> = {
  W: 0,
  U: 1,
  B: 2,
  R: 3,
  G: 4,
}

function cardSortKey(card: DraftCard): string {
  const rarity = RARITY_ORDER[(card.rarity ?? 'common').toLowerCase()] ?? 3
  let color: number
  if (card.typeLine?.toLowerCase().includes('land')) {
    color = 7
  } else if ((card.colors?.length ?? 0) > 1) {
    color = 5
  } else if (card.colors?.length === 1) {
    color = COLOR_ORDER[card.colors[0]!] ?? 6
  } else {
    color = 6
  }
  return `${rarity}${color}${card.name}`
}

function cardScore(card: DraftCard): number {
  return card.score != null && Number.isFinite(card.score) && card.score > -100
    ? card.score
    : -Infinity
}

function sortPack(pack: DraftCard[], mode: 'ranked' | 'natural', hasScores: boolean): DraftCard[] {
  if (mode === 'ranked' && !hasScores) {
    return pack
  }
  return [...pack].sort((a, b) => {
    if (mode === 'ranked' && cardScore(a) !== cardScore(b)) {
      return cardScore(b) - cardScore(a)
    }
    return cardSortKey(a).localeCompare(cardSortKey(b))
  })
}

export interface DraftWorkspaceProps {
  set?: SealedSet
  sidePicks?: string[]
  sideboard?: boolean
  onToggleSideboard?: () => void
  recommendation?: string | null
  pack: DraftCard[]
  pool: DraftCard[]
  round: number
  pick: number
  picking?: boolean
  error?: string | null
  autoPicking?: boolean
  onLeave?: () => void
  leaveLabel?: string
  onPick: (card: DraftCard) => void
  onAutoPick?: () => void
}

/** Store-free draft table: owns presentation state and renders supplied draft values. */
export function DraftWorkspace({
  set,
  sidePicks,
  sideboard,
  onToggleSideboard,
  recommendation,
  pack,
  pool,
  round,
  pick,
  picking = false,
  error = null,
  autoPicking = false,
  onPick,
  onLeave,
  leaveLabel,
  onAutoPick,
}: DraftWorkspaceProps) {
  const [sortMode, setSortMode] = useState<'ranked' | 'natural'>('natural')
  const reading = useCatalogReading()
  const anchor = reading.pointed
  const shown =
    anchor?.row.isConnected &&
    (pool.some((card) => card === anchor.card) ||
      (!picking && !autoPicking && pack.some((card) => card === anchor.card)))
      ? anchor
      : null

  const hasScores = pack.some((card) => cardScore(card) > -Infinity)
  const sortedPack = sortPack(pack, sortMode, hasScores)
  const { regionRef, ...readerEvents } = shown ? reading.previewEvents(shown.row) : {}

  return (
    <div className={styles.draftLayout} style={{ backgroundImage: set && setArt(set.code) }}>
      <DraftPackArea
        set={set}
        pool={pool}
        recommendation={recommendation}
        pack={sortedPack}
        round={round}
        pick={pick}
        picking={picking || autoPicking}
        reading={reading}
        error={error}
        autoPicking={autoPicking}
        sortMode={sortMode}
        hasScores={hasScores}
        onPick={onPick}
        onLeave={onLeave}
        leaveLabel={leaveLabel}
        onToggleAutoPick={onAutoPick}
        onToggleSort={() => setSortMode((mode) => (mode === 'ranked' ? 'natural' : 'ranked'))}
      />

      <div className={styles.draftSidebar}>
        <DraftPoolSidebar
          set={set}
          sidePicks={sidePicks}
          sideboard={sideboard}
          onToggleSideboard={onToggleSideboard}
          autoPicking={autoPicking}
          pool={pool}
          reading={reading}
        />
        <div className={styles.draftReader} {...readerEvents}>
          {shown && (
            <CatalogCardReading
              key={shown.card.name}
              card={catalogCardView(shown.card)}
              regionRef={regionRef}
            />
          )}
        </div>
      </div>
    </div>
  )
}
