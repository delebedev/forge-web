import { useEffect, useState } from 'react'
import type { DraftCard, SealedSet } from '@shared/api/contracts'
import { Card } from '@shared/cards/Card'
import { catalogCardView } from '@shared/cards/catalog-card-view'
import { webDraftCards } from '@shared/cards/catalog'
import { Button } from '@shared/ui/Button'
import { Modal } from '@shared/ui/Modal'
import styles from './SetGuide.module.css'

export function ColorPips({ colors }: { colors: string }) {
  return (
    <span className={styles.pips} aria-label={colors}>
      {[...colors].map((color) => (
        <i key={color} className={'ms ms-cost ms-' + color.toLowerCase()} aria-hidden="true" />
      ))}
    </span>
  )
}

export function poolColors(pool: DraftCard[]) {
  return [...'WUBRG'].map((color) => ({
    color,
    count: pool.filter((card) => card.colors.includes(color)).length,
  }))
}

export function leaningTheme(set: SealedSet, pool: DraftCard[]) {
  const colors = poolColors(pool)
    .filter((entry) => entry.count > 0)
    .sort((a, b) => b.count - a.count)
  return set.archetypes?.find(({ pair }) =>
    [...pair].every((color) => colors.slice(0, pair.length).some((entry) => entry.color === color)),
  )
}

function GuideCards({ names }: { names: string[] }) {
  const [cards, setCards] = useState<DraftCard[]>([])
  useEffect(() => {
    let current = true
    void webDraftCards(names).then((items) => {
      if (current) {
        setCards(items)
      }
    })
    return () => {
      current = false
    }
  }, [names])
  return (
    <div className={styles.cards}>
      {cards.map((card) => (
        <div key={card.name}>
          <Card card={catalogCardView(card)} variant="preview" actionChrome={false} />
        </div>
      ))}
    </div>
  )
}

export function SetGuide({ set, pool = [] }: { set: SealedSet; pool?: DraftCard[] }) {
  const [chosen, setChosen] = useState<string>()
  const lean = leaningTheme(set, pool)
  const theme = set.archetypes?.find((item) => item.pair === chosen) ?? lean ?? set.archetypes?.[0]
  if (!theme) {
    return set.highlights?.length ? (
      <section className={styles.guide}>
        <h2>Cards to watch</h2>
        <p>Leading commons and uncommons in Forge’s draft rankings for {set.name}.</p>
        <GuideCards names={set.highlights} />
      </section>
    ) : null
  }
  return (
    <section className={styles.guide} aria-label="Set guide">
      <h2>Draft archetypes</h2>
      <div className={styles.layout}>
        <div className={styles.choices}>
          {set.archetypes?.map((item) => (
            <button
              type="button"
              key={item.pair}
              aria-pressed={item.pair === theme.pair}
              onClick={() => setChosen(item.pair)}
            >
              <ColorPips colors={item.pair} />
              <span>{item.name}</span>
              {item === lean && <small>Pool</small>}
            </button>
          ))}
        </div>
        <div className={styles.detail}>
          <div className={styles.plan} aria-live="polite">
            <h3>
              <ColorPips colors={theme.pair} />
              {theme.name}
            </h3>
            <p>{theme.strategy}</p>
            {theme.signposts?.length && (
              <>
                <small>Signposts</small>
                {theme.signposts.map((name) => (
                  <div key={name}>
                    {name}
                    {pool.some((card) => card.name === name) && ' ✓'}
                  </div>
                ))}
              </>
            )}
          </div>
          {theme.signposts?.length && <GuideCards key={theme.pair} names={theme.signposts} />}
        </div>
      </div>
    </section>
  )
}

export function GuideButton({ set, pool }: { set?: SealedSet; pool: DraftCard[] }) {
  const [open, setOpen] = useState(false)
  if (!set || !(set.archetypes?.length || set.highlights?.length)) {
    return null
  }
  return (
    <>
      <Button size="compact" variant="secondary" onClick={() => setOpen(true)}>
        Set guide
      </Button>
      <Modal open={open} title={set.name} maxWidth="1280px" onClose={() => setOpen(false)}>
        <div className={styles.guideBody}>
          <SetGuide set={set} pool={pool} />
        </div>
      </Modal>
    </>
  )
}
