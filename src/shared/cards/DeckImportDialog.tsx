/** The import dialog: a view over the shared decklist check that commits on confirm. */

import { useState } from 'react'
import { parseManaSymbols } from '@shared/cards/mana'
import { commanderCandidates } from '@shared/cards/parse-decklist'
import { type ParseDecklistResponse } from '@shared/api/contracts'
import { type DeckListSource } from '@shared/observability/analytics-deck-import'
import { Button } from '@shared/ui/Button'
import { SelectField, TextArea, TextField } from '@shared/ui/Field'
import { Modal } from '@shared/ui/Modal'
import { useDecklistCheck } from './decklist-check'
import { UnresolvedNames } from './UnresolvedNames'
import styles from './DeckImportDialog.module.css'

export interface ImportedDeck {
  name: string
  deck: ParseDecklistResponse
}

export function DeckImportDialog({
  format,
  destination,
  source,
  onClose,
  onImport,
}: {
  format?: 'Commander' | 'Timeless'
  destination: 'editor' | 'play'
  /** Where the dialog was opened, for the import events. */
  source: Exclude<DeckListSource, 'home'>
  onClose: () => void
  onImport: (data: ImportedDeck) => void | Promise<void>
}) {
  const [state, check] = useDecklistCheck(source)
  const [deckName, setDeckName] = useState('')
  const { text: deckText, checking: parsing, saving, deck, errors, unresolved, leftOut } = state
  const { commanderIndex, partnerIndex } = state
  const mainboard = deck?.mainboard ?? []
  const sideboard = deck?.sideboard ?? []
  const commandZone = deck?.commandZone ?? []
  const commanderOptions = commanderCandidates(mainboard)

  function reset(): void {
    check.reset()
    setDeckName('')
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

        {!deck ? (
          <>
            <label>
              Deck list
              <TextArea
                className={styles.importTextarea}
                placeholder={'[Deck]\n4 Llanowar Elves\n4 Giant Growth\n…\n\n[Sideboard]\n2 Negate'}
                value={deckText}
                disabled={parsing}
                onChange={(e) => check.setText(e.currentTarget.value)}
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
                onAccept={(names) => void check.acceptSuggestions(names)}
                onContinueWithout={() => void check.continueWithout()}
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
                onClick={() => void check.check()}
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
                  check.invalidate()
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
                  onChange={(e) => check.setCommander(e.target.value)}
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
                  onChange={(e) => check.setPartner(e.target.value)}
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
              <Button
                size="compact"
                onClick={() =>
                  void check.submit(format, (selected) =>
                    onImport({ name: deckName.trim() || 'Imported deck', deck: selected }),
                  )
                }
                disabled={parsing}
              >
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
