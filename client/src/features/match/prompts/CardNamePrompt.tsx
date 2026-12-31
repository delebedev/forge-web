import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import type { CardNamePromptView } from '@engine/state/gre-prompt-types'
import type { CardView } from '@engine/state/gre-view-types'
import type { CardNameControls } from '@engine/runtime/prompts/family'
import { CARD_NAME_INPUT_LIMIT } from '@engine/runtime/prompts/card-name'
import { loadCardNames, suggestCardNames, type CardName } from '@shared/cards/card-names'
import { TextField } from '@shared/ui/Field'
import { cx } from '@shared/react/cx'
import styles from './PromptDock.module.css'

/** The names to suggest, read when a player is first asked for one. Without them the field still works. */
function useCardNames(asked: boolean): CardName[] | null {
  const [names, setNames] = useState<CardName[] | null>(null)
  useEffect(() => {
    if (!asked) {
      return
    }
    let current = true
    loadCardNames().then(
      (loaded) => current && setNames(loaded),
      () => {},
    )
    return () => {
      current = false
    }
  }, [asked])
  return names
}

export function CardNamePrompt({
  view,
  controls,
  cards = [],
}: {
  view: CardNamePromptView
  controls: CardNameControls | null
  /** Cards the viewer sees on the table; their names come first. */
  cards?: CardView[]
}) {
  const disabled = !controls || view.waiting
  const names = useCardNames(!!controls)
  const seen = cards.map((card) => card.name).join('\n')
  const suggestions = useMemo(
    () => (names ? suggestCardNames(names, view.value, new Set(seen.split(/\n| \/\/ /))) : []),
    [names, view.value, seen],
  )
  const [picked, setPicked] = useState(0)
  const active = suggestions.length ? Math.min(picked, suggestions.length - 1) : -1
  const listId = useId()
  const list = useRef<HTMLDivElement>(null)
  useEffect(() => {
    list.current?.children[active]?.scrollIntoView({ block: 'nearest' })
  }, [active])

  const submit = (name = suggestions[active]) => {
    if (disabled) {
      return
    }
    if (name) {
      // The chosen name now leads its own list, and stays the choice if the answer is not delivered.
      setPicked(0)
      controls.edit(name)
    }
    void controls.submit()
  }
  const move = (event: KeyboardEvent) => {
    const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0
    if (step && suggestions.length) {
      event.preventDefault()
      setPicked((active + step + suggestions.length) % suggestions.length)
    }
  }
  return (
    <form
      className={styles.nameForm}
      onSubmit={(event) => {
        event.preventDefault()
        if (view.canSubmit) {
          submit()
        }
      }}
    >
      <div className={styles.choiceFilter}>
        <label>
          Card name
          <TextField
            value={view.value}
            onChange={(event) => {
              setPicked(0)
              controls?.edit(event.target.value)
            }}
            onKeyDown={move}
            disabled={disabled}
            maxLength={CARD_NAME_INPUT_LIMIT}
            autoComplete="off"
            spellCheck={false}
            aria-invalid={Boolean(view.validationError)}
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={suggestions.length > 0}
            aria-controls={listId}
            aria-activedescendant={active < 0 ? undefined : `${listId}-${active}`}
          />
        </label>
        {view.validationError && <p role="alert">{view.validationError}</p>}
      </div>
      <div className={styles.promptBody}>
        <div
          ref={list}
          id={listId}
          role="listbox"
          aria-label="Matching cards"
          className={styles.targetList}
        >
          {suggestions.map((name, index) => (
            <button
              key={name}
              id={`${listId}-${index}`}
              type="button"
              role="option"
              tabIndex={-1}
              aria-selected={index === active}
              className={cx(styles.target, index === active && styles.selected)}
              disabled={disabled}
              onClick={() => submit(name)}
            >
              {name}
            </button>
          ))}
        </div>
        {names && !suggestions.length && view.value.trim() && (
          <p role="status" className={styles.selectionHint}>
            No card has this name.
          </p>
        )}
      </div>
      <div className={styles.promptFooter}>
        <button
          type="submit"
          className={cx(styles.target, styles.done)}
          disabled={disabled || !view.canSubmit}
        >
          Name card
        </button>
      </div>
    </form>
  )
}
