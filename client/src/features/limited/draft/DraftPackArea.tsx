/**
 * Draft pack header, controls, and selectable card grid.
 */

import { Card } from '@shared/cards/Card'
import type { DraftCard, SealedSet } from '@shared/api/contracts'
import { catalogCardView } from '@shared/cards/catalog-card-view'
import { cx } from '@shared/react/cx'
import { useState } from 'react'
import { GuideButton } from '../SetGuide'
import { Button } from '@shared/ui/Button'
import styles from './DraftPackArea.module.css'

function rarityClass(rarity: string | null | undefined): string | false {
  if (!rarity) {
    return false
  }
  const r = rarity.toLowerCase()
  if (r === 'mythic' || r === 'mythic rare') {
    return styles.rarityMythic
  }
  if (r === 'rare') {
    return styles.rarityRare
  }
  if (r === 'uncommon') {
    return styles.rarityUncommon
  }
  return false
}

function scoreLabel(score: number | null | undefined): string {
  if (score == null || score <= -100) {
    return ''
  }
  return Math.round(score).toString()
}

function scoreGrade(score: number | null | undefined): string | false {
  if (score == null || score <= -100) {
    return false
  }
  if (score >= 80) {
    return styles.scoreHigh
  }
  if (score >= 50) {
    return styles.scoreMid
  }
  return styles.scoreLow
}

export function DraftPackArea({
  set,
  pool,
  recommendation,
  pack,
  round,
  pick,
  picking,
  error,
  autoPicking,
  sortMode,
  hasScores,
  onPick,
  onLeave,
  leaveLabel = 'Save & exit',
  onToggleAutoPick,
  onToggleSort,
}: {
  set?: SealedSet
  pool: DraftCard[]
  recommendation?: string | null
  pack: DraftCard[]
  round: number
  pick: number
  picking: boolean
  error: string | null
  autoPicking: boolean
  sortMode: 'ranked' | 'natural'
  hasScores: boolean
  onLeave?: () => void
  leaveLabel?: string
  onPick: (card: DraftCard) => void
  onToggleAutoPick?: () => void
  onToggleSort: () => void
}) {
  const [inspect, setInspect] = useState<DraftCard | null>(null)
  const [hint, setHint] = useState(false)
  const passDirection = round % 2 === 0 ? 'left' : 'right'

  return (
    <div className={styles.packArea}>
      <div className={styles.packHeader}>
        <div className={styles.roundInfo}>
          {set && (
            <strong className={styles.setCode}>
              <i className={'ss ss-' + set.code.toLowerCase()} /> {set.code}
            </strong>
          )}
          <span className={styles.roundBadge}>Pack {round + 1}</span>
          <span className={styles.pickBadge}>Pick {pick + 1}</span>
          <span className={cx(styles.directionBadge, passDirection === 'right' && styles.right)}>
            {passDirection === 'left' ? '←' : '→'} Pass {passDirection}
          </span>
        </div>
        <div className={styles.packActions}>
          <GuideButton set={set} pool={pool} />
          {recommendation && !autoPicking && (
            <Button
              size="compact"
              variant="secondary"
              aria-pressed={hint}
              onClick={() => setHint(!hint)}
            >
              Hint
            </Button>
          )}
          {onToggleAutoPick && (
            <Button
              variant={autoPicking ? 'primary' : 'secondary'}
              size="compact"
              onClick={onToggleAutoPick}
            >
              {autoPicking ? 'Pause auto-pick' : 'Auto-pick draft'}
            </Button>
          )}
          <button
            className={cx(styles.sortToggle, sortMode === 'ranked' && styles.active)}
            type="button"
            onClick={onToggleSort}
            title={
              sortMode === 'natural'
                ? 'Sorted by rarity/color'
                : hasScores
                  ? 'Sorted by score'
                  : 'Original pack order'
            }
          >
            {sortMode === 'natural' ? 'Natural' : hasScores ? 'Ranked' : 'Pack order'}
          </button>
          {onLeave && (
            <Button size="compact" variant="secondary" disabled={picking} onClick={onLeave}>
              {leaveLabel}
            </Button>
          )}
        </div>
      </div>

      <div className={cx(styles.packGrid, picking && styles.disabled)}>
        {pack.map((card, i) => {
          const signpost = set?.archetypes?.find((arch) => arch.signposts?.includes(card.name))
          const recommended = (hint || autoPicking) && recommendation === card.name
          const badge = recommended ? 'Forge pick' : signpost?.name
          return (
            <div
              key={card.name + i}
              className={cx(
                styles.packCard,
                rarityClass(card.rarity),
                recommended && styles.recommended,
              )}
            >
              {badge && <span className={styles.signpost}>{badge}</span>}
              {card.score != null && scoreLabel(card.score) && (
                <div className={cx(styles.scorePill, scoreGrade(card.score))}>
                  {scoreLabel(card.score)}
                </div>
              )}
              <Card
                card={catalogCardView(card, i)}
                variant="preview"
                actionChrome={false}
                disabled={picking}
                onHover={(value) => setInspect(value && !picking ? card : null)}
                onClick={() => {
                  setInspect(null)
                  onPick(card)
                }}
                ariaLabel={[scoreLabel(card.score), card.name, badge].filter(Boolean).join(' ')}
              />
            </div>
          )
        })}
      </div>
      {inspect && !picking && pack.includes(inspect) && (
        <aside className={styles.inspection} aria-label={inspect.name + ' inspection'}>
          <Card card={catalogCardView(inspect)} variant="preview" actionChrome={false} />
        </aside>
      )}

      {error && <div className={styles.draftError}>{error}</div>}
    </div>
  )
}
