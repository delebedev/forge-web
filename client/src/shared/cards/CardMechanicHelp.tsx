import type { MechanicHelp } from '@engine/state/gre-view-types'
import { keywordIcons, parseManaSymbols } from './mana'
import { renderRulesText } from './ComposedCardBody'
import styles from './CardMechanicHelp.module.css'

export function keyedMechanicHelp(items: MechanicHelp[]) {
  const occurrences = new Map<string, number>()
  return items.map((item) => {
    const content = JSON.stringify([
      item.keyword,
      item.title,
      item.cost ?? '',
      item.description,
      item.faceName ?? '',
    ])
    const occurrence = occurrences.get(content) ?? 0
    occurrences.set(content, occurrence + 1)
    // Metadata has no row id; only equal-content occurrences are interchangeable.
    return { item, key: JSON.stringify([content, occurrence]) }
  })
}

export function CardMechanicHelp({ items }: { items: MechanicHelp[] }) {
  if (items.length === 0) {
    return null
  }

  return (
    <aside className={styles.panel} aria-label="Card mechanics" data-mechanic-help>
      {keyedMechanicHelp(items).map(({ item, key }) => {
        const icon = keywordIcons([{ keyword: item.keyword, text: item.title }])[0]
        const cost = parseManaSymbols(item.cost ?? '')

        return (
          <section className={styles.mechanic} key={key}>
            <h2 className={styles.title}>
              <span className={styles.icon} aria-hidden="true">
                <i className={icon?.classes ?? 'ms ms-ability-static'} />
              </span>
              <span>{renderRulesText(item.title)}</span>
              {cost.length > 0 && (
                <span
                  className={styles.cost}
                  aria-label={`Cost ${cost.map((symbol) => symbol.label).join(' ')}`}
                >
                  {cost.map((symbol, index) => (
                    <i
                      className={symbol.classes}
                      aria-hidden="true"
                      key={`${symbol.label}:${index}`}
                    />
                  ))}
                </span>
              )}
            </h2>
            {item.faceName && <small className={styles.face}>{item.faceName}</small>}
            {item.description && <p>{renderRulesText(item.description)}</p>}
          </section>
        )
      })}
    </aside>
  )
}
