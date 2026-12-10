/**
 * Paste a deck list and play it: the shared deck check, fixed in place, then straight
 * into a game against a random ready-made deck. The start module loads on first use.
 */

import { useRef, useState } from 'react'
import type { ParseDecklistResponse } from '@shared/api/contracts'
import { CommanderChoice } from '@shared/cards/CommanderChoice'
import { UnresolvedNames } from '@shared/cards/UnresolvedNames'
import { useDecklistCheck } from '@shared/cards/decklist-check'
import type { UnresolvedName } from '@shared/cards/unresolved-card-names'
import { Button } from '@shared/ui/Button'
import { TextArea } from '@shared/ui/Field'
import { deckBoxFormat, deckBoxGameType } from './deck-box-game'
import styles from './DeckBox.module.css'

const loadStart = () => import('./deck-box-start')
type StartModule = Awaited<ReturnType<typeof loadStart>>

const START_LOAD_FAILED = 'Could not start the game. Reload the page and try again.'

const PLACEHOLDER = '4 Lightning Bolt\n4 Monastery Swiftspear\n20 Mountain\n…'

export function DeckBox({ source }: { source: 'home' | 'setup' }) {
  const [state, check] = useDecklistCheck(source)
  const [choosingType, setChoosingType] = useState(false)
  const [startError, setStartError] = useState<string | null>(null)
  const warmed = useRef(false)
  const busy = state.checking || state.saving
  const errors = startError ? [...state.errors, startError] : state.errors

  function warm(): void {
    if (!warmed.current) {
      warmed.current = true
      void loadStart()
        .then((start) => start.warmEngine(new AbortController().signal))
        .catch(() => undefined)
    }
  }

  /** The start module when it loads and the browser can run a game; otherwise says why not. */
  async function startModule(): Promise<StartModule | null> {
    let start: StartModule
    try {
      start = await loadStart()
    } catch {
      setStartError(START_LOAD_FAILED)
      return null
    }
    const unavailable = start.unavailableMessage()
    if (unavailable) {
      setStartError(unavailable)
      return null
    }
    return start
  }

  /** Plays a clean list, or asks which game a 100-card list without a commander is. */
  async function play(
    deck: ParseDecklistResponse | null,
    chosen?: 'commander' | 'constructed',
  ): Promise<void> {
    if (!deck) {
      return
    }
    const detected = deckBoxGameType(deck)
    if (detected === 'choose' && !chosen) {
      setChoosingType(true)
      return
    }
    const gameType = chosen ?? (detected === 'choose' ? 'constructed' : detected)
    const start = await startModule()
    if (!start) {
      return
    }
    await check.submit(deckBoxFormat(gameType), (checked) => {
      const result = start.playPastedDeck(checked, gameType)
      if (!result.ok) {
        throw new Error(result.error)
      }
    })
  }

  async function playThisDeck(): Promise<void> {
    setStartError(null)
    // A browser that cannot run the engine cannot check the list either: say so first.
    if (!(await startModule())) {
      return
    }
    const deck = state.deck ?? (await check.check())
    await play(deck, choosingType ? 'commander' : undefined)
  }

  function playAsConstructed(): void {
    check.setCommander('')
    void play(state.deck, 'constructed')
  }

  async function playReadyMade(): Promise<void> {
    setStartError(null)
    const start = await startModule()
    const result = start?.playReadyMadeDeck(source)
    if (result && !result.ok) {
      setStartError(result.error)
    }
  }

  return (
    <div className={styles.box}>
      <label className={styles.field}>
        Paste your deck list
        <TextArea
          className={styles.list}
          placeholder={PLACEHOLDER}
          value={state.text}
          disabled={busy}
          rows={6}
          onFocus={warm}
          onChange={(event) => {
            setChoosingType(false)
            setStartError(null)
            check.setText(event.currentTarget.value)
          }}
        />
      </label>

      {state.unresolved.length > 0 && (
        <UnresolvedNames
          names={state.unresolved}
          disabled={busy}
          onAccept={(names: UnresolvedName[]) =>
            void check.acceptSuggestions(names).then((deck) => play(deck))
          }
          onContinueWithout={() => void check.continueWithout().then((deck) => play(deck))}
        />
      )}

      {choosingType && state.deck && (
        <div className={styles.choice}>
          <p>This list has 100 cards. Choose its commander to play Commander.</p>
          <CommanderChoice label="Commander" state={state} check={check} />
          <Button variant="secondary" size="compact" disabled={busy} onClick={playAsConstructed}>
            Play as a 60-card deck
          </Button>
        </div>
      )}

      {errors.length > 0 && (
        <div className={styles.errors} role="alert">
          {errors.map((error, index) => (
            <p key={index}>{error}</p>
          ))}
        </div>
      )}

      <Button
        disabled={busy || !state.text.trim()}
        onClick={() => {
          warm()
          void playThisDeck()
        }}
      >
        {state.saving ? 'Preparing game…' : state.checking ? 'Checking deck…' : 'Play this deck'}
      </Button>
      <button
        type="button"
        className={styles.readyMade}
        disabled={busy}
        onClick={() => void playReadyMade()}
      >
        No deck? Play a ready-made one
      </button>
    </div>
  )
}

/** The box above the `/play/game` lobby, for a visitor with no remembered deck. */
export function SetupDeckBox() {
  return (
    <section className={styles.setup} aria-labelledby="setup-deck-box">
      <h2 id="setup-deck-box">Play your own deck</h2>
      <DeckBox source="setup" />
    </section>
  )
}
