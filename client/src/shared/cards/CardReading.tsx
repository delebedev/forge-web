import type { CardView, MechanicHelp } from '@engine/state/gre-view-types'
import type { ReactNode, Ref } from 'react'
import { cardRulesPresentation } from './card-rules'
import { ComposedCardBody, cardBodyFromView } from './ComposedCardBody'
import { CardMechanicHelp } from './CardMechanicHelp'
import styles from './CardReading.module.css'

export function cardReadingModel(card: CardView) {
  const rules = cardRulesPresentation(card, true)
  const body = cardBodyFromView(card, rules)
  const panes = body.layout === 'room' || body.layout === 'split'
  const others =
    body.layout === 'room'
      ? body.doors
      : body.layout === 'split'
        ? body.faces
        : (body.layout === 'battle' || body.layout === 'two-faced') &&
            body.reverseFace &&
            body.reverseFaceRules
          ? [body.reverseFace]
          : []
  return {
    body,
    help: [
      ...(panes ? [] : rules.mechanicHelp),
      ...others.flatMap((face) =>
        (face.mechanicHelp ?? []).map((item) => ({ ...item, faceName: face.name })),
      ),
    ],
  }
}

/** The face and passive help go through a single vertical reading surface. */
export function CardReading({
  name,
  children,
  help,
  detailsPending,
  outerScroll,
  regionRef,
}: {
  name: string
  children: ReactNode
  help: MechanicHelp[]
  detailsPending?: boolean
  outerScroll?: boolean
  regionRef?: Ref<HTMLElement>
}) {
  return (
    <aside
      ref={regionRef}
      className={styles.region}
      data-card-inspection=""
      data-reading-outer-scroll={outerScroll || undefined}
      aria-label={`${name} inspection`}
      tabIndex={-1}
    >
      <div className={styles.contents}>
        <div className={styles.face}>
          {children}
          {detailsPending && <p className={styles.unavailable}>Card details unavailable</p>}
        </div>
        <CardMechanicHelp items={help} />
      </div>
    </aside>
  )
}

export function CatalogCardReading({
  card,
  regionRef,
}: {
  card: CardView
  regionRef?: Ref<HTMLElement>
}) {
  const { body, help } = cardReadingModel(card)
  return (
    <CardReading
      name={card.name}
      help={help}
      detailsPending={card.detailsPending}
      regionRef={regionRef}
    >
      <ComposedCardBody card={body} readingSize="readable" showFaceRules />
    </CardReading>
  )
}
