/** Owns import validation until the caller commits the resolved deck. */

import { useEffect, useRef, useState } from 'react'
import {
  trackDeckImportException,
  trackDeckImportRejected,
  trackDeckImportUnresolved,
  trackDeckPaste,
} from '@shared/observability/analytics'
import { decklistRejectionCauses } from '@shared/cards/decklist-rejection'
import { loadCardIndex } from '@shared/cards/card-index'
import {
  decklistNames,
  describeUnresolvedName,
  removeCardLines,
  replaceCardName,
  unresolvedCardNames,
  unresolvedNameKinds,
  type UnresolvedName,
} from '@shared/cards/unresolved-card-names'
import { parseManaSymbols } from '@shared/cards/mana'
import {
  commanderCandidates,
  formatDecklist,
  parseDecklist,
  selectCommanders,
  validateDecklist,
} from '@shared/cards/parse-decklist'
import { type DecklistCard, type ParseDecklistResponse } from '@shared/api/contracts'
import { Button } from '@shared/ui/Button'
import { SelectField, TextArea, TextField } from '@shared/ui/Field'
import { Modal } from '@shared/ui/Modal'
import styles from './DeckImportDialog.module.css'

export interface ImportedDeck {
  name: string
  deck: ParseDecklistResponse
}

export function DeckImportDialog({
  format,
  destination,
  onClose,
  onImport,
}: {
  format?: 'Commander' | 'Timeless'
  destination: 'editor' | 'play'
  onClose: () => void
  onImport: (data: ImportedDeck) => void | Promise<void>
}) {
  const [deckText, setDeckText] = useState('')
  const [deckName, setDeckName] = useState('')
  const [parsing, setParsing] = useState(false)
  const [parsed, setParsed] = useState(false)
  const [mainboard, setMainboard] = useState<DecklistCard[]>([])
  const [sideboard, setSideboard] = useState<DecklistCard[]>([])
  const [commandZone, setCommandZone] = useState<DecklistCard[]>([])
  const [errors, setErrors] = useState<string[]>([])
  const [unresolved, setUnresolved] = useState<UnresolvedName[]>([])
  const [suggestionsAccepted, setSuggestionsAccepted] = useState(0)
  const [leftOut, setLeftOut] = useState<string[]>([])
  const [commanderIndex, setCommanderIndex] = useState('')
  const [partnerIndex, setPartnerIndex] = useState('')
  const requestVersion = useRef(0)
  const [saving, setSaving] = useState(false)
  const commanderOptions = commanderCandidates(mainboard)

  useEffect(
    () => () => {
      requestVersion.current += 1
    },
    [],
  )

  function invalidateRequest(): void {
    requestVersion.current += 1
    setParsing(false)
    setErrors([])
    setUnresolved([])
  }

  /**
   * Shows a refusal and reports it unless [report] is false; [names] the unresolved
   * panel offers are not repeated as errors.
   */
  function reject(
    stage: 'parse' | 'prepare' | 'validate',
    rejection: string[],
    text = deckText,
    names: UnresolvedName[] = [],
    report = true,
  ): void {
    const offered = new Set(names.map(({ name }) => `Card not found: ${name}`))
    setUnresolved(names)
    setErrors(rejection.filter((error) => !offered.has(error)))
    if (!report) {
      return
    }
    trackDeckImportRejected({
      stage,
      causes: decklistRejectionCauses(rejection),
      errorCount: rejection.length,
      inputLength: text.length,
      lineCount: nonBlankLineCount(text),
      unresolved: unresolvedNameKinds(names),
    })
  }

  /**
   * Unresolved names the dialog can fix in the pasted text. A name the text does not
   * visibly contain keeps its plain error instead.
   */
  async function recoverableNames(text: string, rejection: string[]): Promise<UnresolvedName[]> {
    const names = unresolvedCardNames(rejection).filter((name) => decklistNames(text, name))
    if (!names.length) {
      return []
    }
    const index = await loadCardIndex().catch(() => null)
    return index ? names.map((name) => describeUnresolvedName(index, name)) : []
  }

  /**
   * Checks [text]. A recheck after a recovery action is not a new paste, so its
   * refusal is shown but not reported again.
   */
  async function handleParse(text = deckText, recovery = false): Promise<void> {
    if (!text.trim()) {
      invalidateRequest()
      return
    }
    const version = ++requestVersion.current
    setParsing(true)
    setErrors([])
    setUnresolved([])
    try {
      const result = await parseDecklist(text)
      if (version !== requestVersion.current) {
        return
      }
      if (result.ok) {
        setMainboard(result.deck.mainboard)
        setSideboard(result.deck.sideboard)
        setCommandZone(result.deck.commandZone)
        setCommanderIndex('')
        setPartnerIndex('')
        setParsed(true)
      } else {
        const names = await recoverableNames(text, result.errors)
        if (version !== requestVersion.current) {
          return
        }
        reject('parse', result.errors, text, names, !recovery)
      }
    } finally {
      if (version === requestVersion.current) {
        setParsing(false)
      }
    }
  }

  async function handleImport(): Promise<void> {
    const selected =
      commandZone.length || commanderIndex === ''
        ? { mainboard, sideboard, commandZone }
        : selectCommanders(
            { mainboard, sideboard, commandZone },
            [commanderIndex, partnerIndex].filter((index) => index !== '').map(Number),
          )
    const version = ++requestVersion.current
    setParsing(true)
    setErrors([])
    try {
      if (format) {
        const mainCount = selected.mainboard.reduce((total, card) => total + card.quantity, 0)
        const commandCount = selected.commandZone.reduce((total, card) => total + card.quantity, 0)
        if (format === 'Commander' && !commandCount) {
          reject('prepare', ['Choose a commander for this deck.'])
          return
        }
        if (format === 'Timeless' && commandCount) {
          reject('prepare', ['Choose Commander to import a deck with a commander.'])
          return
        }
        if (format === 'Commander' ? mainCount + commandCount !== 100 : mainCount < 60) {
          reject('prepare', [
            format === 'Commander'
              ? 'Commander decks need 100 cards including the commanders.'
              : 'Constructed decks need at least 60 main-deck cards. Sideboard cards do not count.',
          ])
          return
        }
      }
      const validation = await validateDecklist(formatDecklist(selected))
      if (version !== requestVersion.current) {
        return
      }
      if (!validation.ok) {
        reject('validate', validation.errors)
        return
      }
      trackDeckPaste({
        cardCount: [...selected.mainboard, ...selected.sideboard, ...selected.commandZone].reduce(
          (total, card) => total + card.quantity,
          0,
        ),
        inputLength: deckText.length,
        lineCount: nonBlankLineCount(deckText),
        suggestionsAccepted,
        namesLeftOut: leftOut.length,
      })
      setSaving(true)
      await onImport({ name: deckName.trim() || 'Imported deck', deck: selected })
    } catch (cause) {
      if (version === requestVersion.current) {
        trackDeckImportException({
          inputLength: deckText.length,
          lineCount: nonBlankLineCount(deckText),
        })
        setErrors([
          cause instanceof Error ? cause.message : 'Could not import your deck. Try again.',
        ])
      }
    } finally {
      setSaving(false)
      if (version === requestVersion.current) {
        setParsing(false)
      }
    }
  }

  /** Applies a recovery edit to the pasted text and checks the result. */
  function recheck(text: string): void {
    setDeckText(text)
    void handleParse(text, true)
  }

  function acceptSuggestions(names: UnresolvedName[]): void {
    let text = deckText
    for (const { name, suggestion } of names) {
      if (suggestion) {
        text = replaceCardName(text, name, suggestion)
      }
    }
    trackDeckImportUnresolved({
      action: names.length === 1 ? 'suggestion' : 'all_suggestions',
      kinds: unresolvedNameKinds(names),
    })
    setSuggestionsAccepted((count) => count + names.length)
    recheck(text)
  }

  function continueWithout(): void {
    trackDeckImportUnresolved({ action: 'without', kinds: unresolvedNameKinds(unresolved) })
    setLeftOut((names) => [...names, ...unresolved.map(({ name }) => name)])
    recheck(
      removeCardLines(
        deckText,
        unresolved.map(({ name }) => name),
      ),
    )
  }

  function reset(): void {
    invalidateRequest()
    setSuggestionsAccepted(0)
    setLeftOut([])
    setDeckText('')
    setDeckName('')
    setParsed(false)
    setMainboard([])
    setSideboard([])
    setCommandZone([])
    setErrors([])
    setCommanderIndex('')
    setPartnerIndex('')
  }

  function handleClose(): void {
    if (saving) {
      return
    }
    reset()
    onClose()
  }

  return (
    <Modal
      open
      onClose={handleClose}
      title={
        format === 'Commander'
          ? 'Import Commander deck'
          : format === 'Timeless'
            ? 'Import Constructed deck'
            : 'Import a deck'
      }
      maxWidth="640px"
    >
      <div className={styles.importDialog}>
        <p>
          Paste your deck list. Include a [Commander] section or choose a commander after checking
          it.
        </p>

        {!parsed ? (
          <>
            <label>
              Deck list
              <TextArea
                className={styles.importTextarea}
                placeholder={'[Deck]\n4 Llanowar Elves\n4 Giant Growth\n…\n\n[Sideboard]\n2 Negate'}
                value={deckText}
                disabled={parsing}
                onChange={(e) => {
                  invalidateRequest()
                  setDeckText(e.currentTarget.value)
                }}
                rows={7}
              />
            </label>
            <details className={styles.formatHelp}>
              <summary>Supported formats</summary>
              <pre>
                {
                  '1 Card Name\n1x Card Name (SET) 18a\nDeck / Sideboard / Commander\n[Deck] / [Sideboard] / [Commander]'
                }
              </pre>
            </details>

            {unresolved.length > 0 && (
              <UnresolvedNames
                names={unresolved}
                disabled={parsing}
                onAccept={acceptSuggestions}
                onContinueWithout={continueWithout}
              />
            )}

            {errors.length > 0 && (
              <div className={styles.importErrors} role="alert">
                {errors.map((err, i) => (
                  <div key={i} className={styles.errorLine}>
                    {err}
                  </div>
                ))}
              </div>
            )}

            <div className={styles.importActions}>
              <Button
                size="compact"
                variant={unresolved.length ? 'secondary' : 'primary'}
                onClick={() => void handleParse()}
                disabled={parsing || !deckText.trim()}
              >
                {parsing ? 'Checking deck…' : 'Check deck'}
              </Button>
            </div>
          </>
        ) : (
          <>
            <label>
              Deck name
              <TextField
                type="text"
                placeholder="Deck name..."
                value={deckName}
                disabled={parsing}
                onChange={(e) => {
                  invalidateRequest()
                  setDeckName(e.currentTarget.value)
                }}
              />
            </label>

            {leftOut.length > 0 && (
              <p className={styles.leftOut}>
                Left out{' '}
                {leftOut.length === 1 ? 'a card that was' : `${leftOut.length} cards that were`} not
                found: {leftOut.join(', ')}
              </p>
            )}
            {commandZone.length > 0 && (
              <p>Commander: {commandZone.map((c) => c.card.name).join(' / ')}</p>
            )}
            {commandZone.length === 0 && format !== 'Timeless' && (
              <label>
                {format === 'Commander' ? 'Choose commander' : 'Commander (optional)'}
                <SelectField
                  disabled={parsing}
                  value={commanderIndex}
                  onChange={(e) => {
                    invalidateRequest()
                    setCommanderIndex(e.target.value)
                    setPartnerIndex('')
                  }}
                >
                  <option value="">No commander</option>
                  {commanderOptions.map(({ card, index }) => (
                    <option key={`${card.grpId}-${index}`} value={index}>
                      {card.card.name}
                    </option>
                  ))}
                </SelectField>
              </label>
            )}
            {commandZone.length === 0 && format !== 'Timeless' && commanderIndex !== '' && (
              <label>
                Second commander (optional)
                <SelectField
                  disabled={parsing}
                  value={partnerIndex}
                  onChange={(e) => {
                    invalidateRequest()
                    setPartnerIndex(e.target.value)
                  }}
                >
                  <option value="">No second commander</option>
                  {commanderOptions.map(({ card, index }) =>
                    index === Number(commanderIndex) ? null : (
                      <option key={`${card.grpId}-${index}`} value={index}>
                        {card.card.name}
                      </option>
                    ),
                  )}
                </SelectField>
                Choose a compatible Partner, Background, or Doctor's companion.
              </label>
            )}
            {errors.length > 0 && (
              <div className={styles.importErrors} role="alert">
                {errors.map((err, i) => (
                  <div key={i} className={styles.errorLine}>
                    {err}
                  </div>
                ))}
              </div>
            )}
            <div className={styles.parsedList}>
              <div className={styles.parsedSection}>
                <div className={styles.sectionHeader}>
                  Mainboard ({mainboard.reduce((s, c) => s + c.quantity, 0)})
                </div>
                {mainboard.map((c, i) => (
                  <div key={i} className={styles.parsedCard}>
                    <span className={styles.cardQty}>{c.quantity}x</span>
                    <span className={styles.cardName}>{c.card.name}</span>
                    {c.card.manaCost && (
                      <span className={styles.cardMana}>
                        {parseManaSymbols(c.card.manaCost).map((sym, j) => (
                          <i key={j} className={sym.classes} title={sym.label} />
                        ))}
                      </span>
                    )}
                  </div>
                ))}
              </div>

              {sideboard.length > 0 && (
                <div className={styles.parsedSection}>
                  <div className={styles.sectionHeader}>
                    Sideboard ({sideboard.reduce((s, c) => s + c.quantity, 0)})
                  </div>
                  {sideboard.map((c, i) => (
                    <div key={i} className={styles.parsedCard}>
                      <span className={styles.cardQty}>{c.quantity}x</span>
                      <span className={styles.cardName}>{c.card.name}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className={styles.importActions}>
              <Button size="compact" onClick={() => void handleImport()} disabled={parsing}>
                {destination === 'editor' ? 'Open in Editor' : 'Import and select'}
              </Button>
              <Button variant="secondary" size="compact" onClick={reset} disabled={saving}>
                Back
              </Button>
            </div>
          </>
        )}
      </div>
    </Modal>
  )
}

/** Names the engine could not resolve, each with its closest card when one is near. */
function UnresolvedNames({
  names,
  disabled,
  onAccept,
  onContinueWithout,
}: {
  names: UnresolvedName[]
  disabled: boolean
  onAccept: (names: UnresolvedName[]) => void
  onContinueWithout: () => void
}) {
  const suggested = names.filter(({ suggestion }) => suggestion)
  return (
    <section className={styles.unresolved} aria-labelledby="deck-import-unresolved" role="alert">
      <h3 id="deck-import-unresolved" className={styles.unresolvedTitle}>
        {names.length === 1 ? 'One card wasn’t found' : `${names.length} cards weren’t found`}
      </h3>
      <ul className={styles.unresolvedList}>
        {names.map((entry) => (
          <li key={entry.name} className={styles.unresolvedRow}>
            <div className={styles.unresolvedText}>
              <span className={styles.unresolvedName}>{entry.name}</span>
              <span className={styles.unresolvedHint}>
                {entry.suggestion ? (
                  <>
                    {entry.kind === 'alchemy_prefix'
                      ? 'The rebalanced version isn’t available. Use '
                      : 'Did you mean '}
                    <strong>{entry.suggestion}</strong>
                    {entry.kind === 'alchemy_prefix' ? ' instead?' : '?'}
                  </>
                ) : (
                  'No close match. Fix the line or leave the card out.'
                )}
              </span>
            </div>
            {entry.suggestion && (
              <Button
                size="compact"
                variant="secondary"
                disabled={disabled}
                onClick={() => onAccept([entry])}
              >
                Use {entry.suggestion}
              </Button>
            )}
          </li>
        ))}
      </ul>
      <div className={styles.unresolvedActions}>
        {suggested.length > 1 && (
          <Button size="compact" disabled={disabled} onClick={() => onAccept(suggested)}>
            Use all {suggested.length} suggestions
          </Button>
        )}
        <Button size="compact" variant="secondary" disabled={disabled} onClick={onContinueWithout}>
          {names.length === 1 ? 'Continue without it' : `Continue without these ${names.length}`}
        </Button>
      </div>
    </section>
  )
}

function nonBlankLineCount(text: string): number {
  return text.split('\n').filter((line) => line.trim()).length
}
