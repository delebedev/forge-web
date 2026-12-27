import { useEffect, useRef, useState } from 'react'
import { useCardIndex } from '@features/decks/use-card-index'
import type { DeckDetail } from '@shared/api/contracts'
import type { DraftPackSets } from '@shared/api/course-records'
import { toWebDeckCards } from '@shared/cards/catalog'
import { Button } from '@shared/ui/Button'
import { DraftPickControls } from '@features/limited/draft/DraftPickControls'
import { LimitedDeckBuilder } from './LimitedDeckBuilder'
import { SetPicker } from './SetPicker'
import { createLimitedEngine } from './limited-engine'
import { limitedDeckDetail } from './limited-deck-detail'
import { tableLimitedRun, type TableLimitedRun } from './table-limited-run'
import styles from './LimitedView.module.css'

type Props = {
  mode: 'draft' | 'sealed'
  onBack: () => void
  onChoose: (deck: DeckDetail) => string | undefined
}

export function TableLimitedPreparation(props: Props) {
  return <Preparation key={props.mode} {...props} />
}

function Preparation({ mode, onBack, onChoose }: Props) {
  const { index, failed, retry } = useCardIndex()
  const [engine] = useState(createLimitedEngine)
  const [run, setRun] = useState<TableLimitedRun>()
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  const mounted = useRef(false)
  const [choice, setChoice] = useState<[string, string?, string?]>()
  const draft = mode === 'draft'
  const name = draft ? 'Draft deck' : 'Sealed deck'
  const sets = index?.sets ?? []
  const defaultCode = sets.find(({ code }) => code === (draft ? 'FDN' : 'NEO'))?.code
  const [a = defaultCode ?? sets[0]?.code ?? '', b = a, c = a] = choice ?? []
  const packSets: DraftPackSets = [a, b, c]

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      engine.release()
    }
  }, [engine])

  async function advance(
    step: (session: ReturnType<typeof tableLimitedRun>) => Promise<TableLimitedRun>,
  ) {
    if (pending.current) {
      return
    }
    pending.current = true
    setBusy(true)
    setError(null)
    try {
      const next = await step(tableLimitedRun(engine))
      if (next.phase === 'building') {
        engine.release()
      }
      if (mounted.current) {
        setRun(next)
      }
    } catch (err) {
      if (mounted.current) {
        setError(err instanceof Error ? err.message : 'Could not prepare this deck. Try again.')
      }
    } finally {
      pending.current = false
      if (mounted.current) {
        setBusy(false)
      } else {
        engine.release()
      }
    }
  }

  function chooseSet(code: string, slot?: number): void {
    if (slot === undefined) {
      setChoice([code])
      return
    }
    const next: [string, string?, string?] = [...(choice ?? [a])]
    next[slot] = code
    setChoice(next)
  }

  if (run?.phase === 'drafting') {
    return (
      <DraftPickControls
        {...run}
        set={sets.find(({ code }) => code === run.request.packSets?.[run.round])}
        error={error}
        picking={busy}
        onPick={(card, toSideboard) => {
          if (run.pack.some(({ name }) => name === card)) {
            void advance((session) => session.pick(run, card, toSideboard))
          }
        }}
        onClearError={() => setError(null)}
        onLeave={onBack}
        leaveLabel="Back to table"
      />
    )
  }

  if (run?.phase === 'building') {
    return (
      <div className={styles.buildScreen}>
        <div className={styles.builderContainer}>
          <LimitedDeckBuilder
            pool={run.pool}
            initialSide={draft ? 'mainboard' : 'sideboard'}
            suggestedDeck={run.suggestedDeck}
            sidePicks={run.sidePicks}
            error={error}
            onBack={onBack}
            backLabel="Back to table"
            submitLabel="Use this deck"
            onSubmit={(mainboard, sideboard) => {
              const deck = limitedDeckDetail(
                `table-limited:${crypto.randomUUID()}`,
                name,
                toWebDeckCards(mainboard),
                toWebDeckCards(sideboard),
                index,
              )
              setError(onChoose(deck) ?? null)
            }}
          />
        </div>
      </div>
    )
  }

  return (
    <div className={styles.setupScreen}>
      <div className={styles.titleRow}>
        <h2 className={styles.setupTitle}>{draft ? 'Booster Draft' : 'Sealed Deck'}</h2>
        <Button variant="secondary" onClick={onBack}>
          Back to table
        </Button>
      </div>
      <p className={styles.rules}>
        {draft
          ? 'Choose any sets. Leaving early discards your picks.'
          : 'Open six boosters. Leaving early discards this pool.'}
      </p>
      {failed ? (
        <div role="alert">
          Couldn’t load the set catalog.{' '}
          <Button variant="secondary" onClick={retry}>
            Try again
          </Button>
        </div>
      ) : (
        <SetPicker
          sets={sets}
          selectedCode={a}
          loading={!index}
          draftPacks={draft ? packSets : undefined}
          onSelect={chooseSet}
        >
          <Button
            disabled={busy || !a}
            onClick={() =>
              void advance((session) =>
                draft ? session.startDraft(packSets) : session.startSealed(a),
              )
            }
          >
            {draft
              ? busy
                ? 'Starting draft…'
                : 'Start Draft'
              : busy
                ? 'Opening packs…'
                : 'Open Packs'}
          </Button>
        </SetPicker>
      )}
      {error && (
        <p role="alert" className={styles.errorMsg}>
          {error}
        </p>
      )}
    </div>
  )
}
