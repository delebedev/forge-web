import { ManaColor } from '@engine/generated/gre'
import { actionTitle } from '@engine/state/gre-action-label'
import { manaColorLabel } from '@engine/state/gre-labels'
import { manaText } from '@shared/cards/mana'
import type { CastProps, OfferMenu } from './casting'

export function Cost({ text }: { text: string }) {
  return (
    <>
      {manaText(text).map((part, i, parts) => {
        if (typeof part === 'string') {
          return part
        }
        const pips = part.map((pip, j) => {
          return typeof pip === 'string' ? (
            pip
          ) : (
            <i key={j} className={pip.classes} role="img" aria-label={pip.label} />
          )
        })
        // Within a sentence, a cost wraps as one word.
        return parts.length === 1 ? (
          pips
        ) : (
          <span key={i} style={{ whiteSpace: 'nowrap' }}>
            {pips}
          </span>
        )
      })}
    </>
  )
}

const symbols: Partial<Record<number, string>> = {
  [ManaColor.White]: 'W',
  [ManaColor.Blue]: 'U',
  [ManaColor.Black]: 'B',
  [ManaColor.Red]: 'R',
  [ManaColor.Green]: 'G',
  [ManaColor.Colorless]: 'C',
}

export function Payments({ view, controls }: CastProps) {
  return (
    <div className="pay-symbols">
      {view.castingOptions.map((o, i) => (
        <div
          key={o.ctoId}
          data-mana-choice
          data-cto-id={o.ctoId}
          role="group"
          aria-label={'Payment ' + (i + 1)}
        >
          {o.manaColors.map((color) => {
            const label = manaColorLabel(color)
            const symbol = symbols[color]
            return (
              <button
                key={color}
                data-mana-color={color}
                data-option-type={o.optionType}
                aria-pressed={o.selectedManaColor === color}
                aria-label={color === ManaColor.Phyrexian ? 'Pay 2 life' : label}
                onClick={() => controls?.selectManaType(o, color)}
              >
                {color === ManaColor.Phyrexian ? (
                  '2 life'
                ) : symbol ? (
                  <Cost text={'{' + symbol + '}'} />
                ) : (
                  label
                )}
              </button>
            )
          })}
        </div>
      ))}
    </div>
  )
}

export function offerAttributes({ action, key }: OfferMenu['offers'][number]) {
  return {
    'data-action-key': key,
    'data-action-type': action.actionType,
    'data-ability-grp-id': action.abilityGrpId || undefined,
    'data-source-zone': action.zoneType,
    'data-alternative-cost': String(!!action.hasAlternativeCost),
    'data-alternative-keyword': action.alternativeKeyword || undefined,
    'data-mana-color': action.manaColor,
  }
}

// Multiple grants can have identical text. Each ability keeps its own row,
// each color its original offer key. Never collapse by label or amount.
export function ManaAbilities({ menu }: { menu: OfferMenu }) {
  const groups = new Map<string, OfferMenu['offers']>()
  for (const offer of menu.offers) {
    const key = offer.manaGroup ?? offer.key
    const row = groups.get(key)
    if (row) {
      row.push(offer)
    } else {
      groups.set(key, [offer])
    }
  }
  return (
    <div className="mana-abilities">
      {[...groups].map(([key, row]) => {
        const first = row[0]
        if (first.manaColor == null) {
          return (
            <button
              className="cast-action"
              key={key}
              {...offerAttributes(first)}
              onClick={() => menu.close(first.key)}
            >
              <Cost text={[first.title, first.cost].filter(Boolean).join(' · ')} />
            </button>
          )
        }
        const label = actionTitle({ ...first.action, manaColor: undefined })
        return (
          <fieldset key={key}>
            <legend>
              <Cost text={[label, first.cost].filter(Boolean).join(' · ')} />
            </legend>
            <div className="pay-symbols">
              {row.map((o) => {
                const color = o.manaColor!
                const symbol = symbols[color]
                return (
                  <button
                    key={o.key}
                    {...offerAttributes(o)}
                    aria-label={o.title}
                    onClick={() => menu.close(o.key)}
                  >
                    {symbol ? <Cost text={'{' + symbol + '}'} /> : manaColorLabel(color)}
                  </button>
                )
              })}
            </div>
          </fieldset>
        )
      })}
    </div>
  )
}
