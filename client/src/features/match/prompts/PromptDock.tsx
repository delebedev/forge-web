import { MulliganPrompt } from './MulliganPrompt'
import { DamagePrompt } from './DamagePrompt'
import { AttackersPrompt } from './AttackersPrompt'
import { BlockersPrompt } from './BlockersPrompt'
import { PaymentPrompt } from './PaymentPrompt'
import { TargetPrompt, isSingleTarget } from './TargetPrompt'
import { SelectionPrompt } from './SelectionPrompt'
import { CastingPrompt } from './CastingPrompt'
import { ReplacementPrompt } from './ReplacementPrompt'
import { OptionalActionPrompt } from './OptionalActionPrompt'
import { OpeningHandPrompt } from './OpeningHandPrompt'
import { DistributionPrompt } from './DistributionPrompt'
import { OrderPrompt } from './OrderPrompt'
import { GroupPrompt } from './GroupPrompt'
import type { PromptBinding } from '@engine/runtime/prompts/family'
import { NumericPrompt } from './NumericPrompt'
import { CardNamePrompt } from './CardNamePrompt'
import { SearchPrompt } from './SearchPrompt'
import { useEffect, useId, useRef, useState } from 'react'
import type { PromptView } from '@engine/state/gre-prompt-types'
import type { BoardArrow } from '@engine/state/arrow-view'
import type { CardView } from '@engine/state/gre-view-types'
import { promptHeading, promptInstruction } from '@engine/state/gre-prompt-view'
import styles from './PromptDock.module.css'

/**
 * Where a decision is drawn. A tray lays its choices out over the table, as card faces where the choices are cards;
 * a dock stays beside the table because the answer is given on the battlefield itself.
 */
export type PromptSurface = 'tray' | 'dock' | 'opening'

export function promptSurface(prompt: PromptView): PromptSurface {
  switch (prompt.kind) {
    case 'mulligan':
      return 'opening'
    case 'group':
    case 'selectN':
    case 'search':
    case 'order':
    case 'replacement':
    case 'castingOptions':
    case 'optionalAction':
    case 'openingHand':
    case 'numericInput':
    case 'cardNameInput':
      return 'tray'
    default:
      return 'dock'
  }
}

/** The decision's title: a target prompt names its count and source, every other prompt its heading. */
export function promptTitle(prompt: PromptView): string {
  if (prompt.kind !== 'targets' || prompt.waiting) {
    return promptHeading(prompt)
  }
  const groups = prompt.targetGroups ?? []
  const heading =
    groups.length === 0
      ? promptHeading(prompt)
      : isSingleTarget(groups)
        ? 'Choose a target'
        : 'Choose targets'
  return `${heading}${prompt.source ? ` for ${prompt.source.name}` : ''}`
}

export function PromptDock({
  prompt,
  binding = null,
  cards = [],
  targetArrows,
  inspectableCards = [],
  onHover,
  onInspect,
  notice = null,
}: {
  prompt: PromptView | null
  binding?: PromptBinding | null
  cards?: CardView[]
  targetArrows?: readonly BoardArrow[]
  /** Further cards the viewer may inspect, such as library cards; used only for the hover and focus preview. */
  inspectableCards?: CardView[]
  onHover?: (card: CardView | null) => void
  onInspect?: (card: CardView) => void
  /**
   * Why the last answer did not happen. A live region rather than a status, so a prompt's own status stays the only
   * one; it stays mounted so its text is announced.
   */
  notice?: string | null
}) {
  const headingRef = useRef<HTMLHeadingElement>(null)
  const headingId = useId()
  const instructionId = useId()
  const interactionKey = prompt?.interactionKey
  // Looking at the table sets a tray aside for this decision only; the next decision opens in full.
  const [asideKey, setAsideKey] = useState<number | null>(null)

  const interactive = !!binding
  useEffect(() => {
    if (interactionKey != null && interactive) {
      const heading = headingRef.current
      // A name can only be typed, so its field takes the focus the heading has elsewhere.
      const field = heading?.closest('section')?.querySelector<HTMLElement>('[role="combobox"]')
      ;(field ?? heading)?.focus()
    }
  }, [interactionKey, interactive])

  if (!prompt) {
    return null
  }

  const cardFor = (id: number) =>
    cards.find((card) => card.instanceId === id) ??
    inspectableCards.find((card) => card.instanceId === id)
  const inspection = (target: EventTarget | null) => {
    const element = target instanceof Element ? target.closest('[data-instance-id]') : null
    return element ? cardFor(Number(element.getAttribute('data-instance-id'))) : undefined
  }
  const surface = promptSurface(prompt)
  const aside = surface === 'tray' && asideKey === prompt.interactionKey
  // Card choices show their faces in a tray; library cards a prompt may show are inspectable only.
  const faces = surface === 'tray' ? [...cards, ...inspectableCards] : cards

  return (
    <section
      onClickCapture={(event) => {
        if (interactive || !onInspect) {
          return
        }
        const card = inspection(event.target)
        if (card) {
          onInspect(card)
        }
      }}
      onMouseOver={(event) => onHover?.(inspection(event.target) ?? null)}
      onMouseLeave={() => onHover?.(null)}
      onFocusCapture={(event) => onHover?.(inspection(event.target) ?? null)}
      onBlurCapture={() => onHover?.(null)}
      className={styles.promptPanel}
      data-prompt={prompt.kind}
      data-surface={surface}
      data-aside={aside || undefined}
      aria-labelledby={headingId}
      aria-describedby={instructionId}
      aria-busy={prompt.waiting}
    >
      <div className={styles.promptHead}>
        <h2 id={headingId} ref={headingRef} tabIndex={-1}>
          {promptTitle(prompt)}
        </h2>
        <p id={instructionId} aria-live="polite">
          {promptInstruction(prompt)}
        </p>
        <p className={styles.notice} aria-live="polite">
          {notice}
        </p>
        {surface === 'tray' && (
          <button
            type="button"
            className={styles.asideToggle}
            aria-pressed={aside}
            onClick={() => setAsideKey(aside ? null : prompt.interactionKey)}
          >
            {aside ? 'Back to choices' : 'View table'}
          </button>
        )}
      </div>

      {prompt.kind === 'mulligan' ? (
        <MulliganPrompt
          view={prompt}
          controls={
            binding?.kind === 'mulligan' && binding.view === prompt ? binding.controls : null
          }
        />
      ) : prompt.kind === 'assignDamage' ? (
        <DamagePrompt
          view={prompt}
          cards={cards}
          controls={
            binding?.kind === 'assignDamage' && binding.view === prompt ? binding.controls : null
          }
        />
      ) : prompt.kind === 'attackers' ? (
        <AttackersPrompt
          view={prompt}
          cards={cards}
          controls={
            binding?.kind === 'attackers' && binding.view === prompt ? binding.controls : null
          }
        />
      ) : prompt.kind === 'blockers' ? (
        <BlockersPrompt
          view={prompt}
          cards={cards}
          controls={
            binding?.kind === 'blockers' && binding.view === prompt ? binding.controls : null
          }
        />
      ) : prompt.kind === 'targets' ? (
        <TargetPrompt
          view={prompt}
          cards={cards}
          controls={
            binding?.kind === 'targets' && binding.view === prompt ? binding.controls : null
          }
        />
      ) : prompt.kind === 'castingOptions' ? (
        <CastingPrompt
          view={prompt}
          cards={faces}
          controls={
            binding?.kind === 'castingOptions' && binding.view === prompt ? binding.controls : null
          }
        />
      ) : prompt.kind === 'payCosts' ? (
        <PaymentPrompt
          targetArrows={targetArrows}
          view={prompt}
          cards={cards}
          controls={
            binding?.kind === 'payCosts' && binding.view === prompt ? binding.controls : null
          }
        />
      ) : prompt.kind === 'selectN' ? (
        <SelectionPrompt
          view={prompt}
          cards={faces}
          controls={
            binding?.kind === 'selectN' && binding.view === prompt ? binding.controls : null
          }
        />
      ) : prompt.kind === 'cardNameInput' ? (
        <CardNamePrompt
          view={prompt}
          cards={cards}
          controls={
            binding?.kind === 'cardNameInput' && binding.view === prompt ? binding.controls : null
          }
        />
      ) : prompt.kind === 'numericInput' ? (
        <NumericPrompt
          view={prompt}
          controls={
            binding?.kind === 'numericInput' && binding.view === prompt ? binding.controls : null
          }
        />
      ) : prompt.kind === 'search' ? (
        <SearchPrompt
          view={prompt}
          cards={faces}
          controls={binding?.kind === 'search' && binding.view === prompt ? binding.controls : null}
        />
      ) : prompt.kind === 'group' ? (
        <GroupPrompt
          view={prompt}
          cards={faces}
          controls={binding?.kind === 'group' && binding.view === prompt ? binding.controls : null}
        />
      ) : prompt.kind === 'replacement' ? (
        <ReplacementPrompt
          view={prompt}
          cards={faces}
          controls={
            binding?.kind === 'replacement' && binding.view === prompt ? binding.controls : null
          }
        />
      ) : prompt.kind === 'optionalAction' ? (
        <OptionalActionPrompt
          view={prompt}
          controls={
            binding?.kind === 'optionalAction' && binding.view === prompt ? binding.controls : null
          }
        />
      ) : prompt.kind === 'openingHand' ? (
        <OpeningHandPrompt
          view={prompt}
          controls={
            binding?.kind === 'openingHand' && binding.view === prompt ? binding.controls : null
          }
        />
      ) : prompt.kind === 'distribution' ? (
        <DistributionPrompt
          view={prompt}
          cards={cards}
          controls={
            binding?.kind === 'distribution' && binding.view === prompt ? binding.controls : null
          }
        />
      ) : prompt.kind === 'order' ? (
        <OrderPrompt
          view={prompt}
          cards={faces}
          controls={binding?.kind === 'order' && binding.view === prompt ? binding.controls : null}
        />
      ) : (
        <div className={styles.promptBody} />
      )}
    </section>
  )
}
