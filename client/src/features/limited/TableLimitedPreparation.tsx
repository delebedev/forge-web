import { Activity, type ReactNode, useEffectEvent, useEffect, useRef, useState } from 'react'
import { currentSeat } from '@features/decks/open-seat'
import { ConfirmDialog } from '@shared/ui/ConfirmDialog'
import { LoadingStatus } from '@shared/ui/LoadingStatus'
import { useCardIndex } from '@features/decks/use-card-index'
import type { DeckDetail } from '@shared/api/contracts'
import { indexDraftCard, toWebDeckCards, webDraftCard } from '@shared/cards/catalog'
import { Button } from '@shared/ui/Button'
import { DraftPickControls } from '@features/limited/draft/DraftPickControls'
import { LimitedDeckBuilder } from './LimitedDeckBuilder'
import { useBoosterLineup } from './use-booster-lineup'
import { SetPicker } from './SetPicker'
import { createLimitedEngine } from './limited-engine'
import { limitedDeckDetail } from './limited-deck-detail'
import { tableLimitedRun, type TableLimitedRun } from './table-limited-run'
import { privateBuildError, tableBuild } from './private-limited-build'
import styles from './LimitedView.module.css'

type Props = {
  mode: 'draft' | 'sealed'
  seatKey?: string
  away?: ReactNode
  createEngine?: typeof createLimitedEngine
  frame: (content: ReactNode, discard?: string) => ReactNode
  onBack: () => void
  onChoose: (deck: DeckDetail) => string | undefined
}

export function TableLimitedPreparation(props: Props) {
  return <Preparation key={props.mode} {...props} />
}

function Preparation({
  mode,
  seatKey,
  away,
  frame,
  onBack,
  onChoose,
  createEngine = createLimitedEngine,
}: Props) {
  const { index, failed, retry } = useCardIndex()
  const [engine] = useState(createEngine)
  const [keeper] = useState(() => (seatKey ? tableBuild(seatKey, mode) : undefined))
  const [saved] = useState(() => keeper?.value())
  const [run, setRun] = useState<TableLimitedRun>()
  const [error, setError] = useState<string | null>(null)
  const [storageError, setStorageError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const parked = useRef(false)
  const pending = useRef(false)
  const mounted = useRef(false)
  const draft = mode === 'draft'
  const name = draft ? 'Draft deck' : 'Sealed deck'
  const sets = index?.sets ?? []
  const defaultCode = sets.find(({ code }) => code === (draft ? 'FDN' : 'NEO'))?.code
  const { packSets, chooseSet } = useBoosterLineup(defaultCode ?? sets[0]?.code ?? '')
  const [selectedCode] = packSets
  const resumed: TableLimitedRun | undefined = saved
    ? {
        phase: 'building',
        pool: saved.pool.map((name) => {
          const card = index?.card(name)
          return card ? indexDraftCard(card) : webDraftCard(name)
        }),
        suggestedDeck: saved.suggestedDeck,
        sidePicks: saved.sidePicks,
      }
    : undefined
  const active = run ?? resumed

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      engine.release()
    }
  }, [engine])

  useEffect(() => {
    if (keeper && saved?.parked) {
      void keeper.update((kept) => kept && { ...kept, parked: false })
    }
  }, [keeper, saved?.parked])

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
        if (next.phase === 'building' && keeper) {
          const result = await keeper.save({
            pool: next.pool.map(({ name }) => name),
            suggestedDeck: next.suggestedDeck,
            sidePicks: next.sidePicks,
          })
          setStorageError(privateBuildError(result))
          if (result === 'conflict') {
            return
          }
        }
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

  const [confirm, setConfirm] = useState(false)
  const loss =
    active || busy
      ? draft
        ? 'You lose your draft picks and deck edits.'
        : 'You lose your Sealed pool and deck edits.'
      : undefined
  if (confirm && (!loss || away)) {
    setConfirm(false)
  }
  function back() {
    if (active?.phase === 'building' && keeper && !storageError) {
      parked.current = true
      void keeper.update((kept) => kept && { ...kept, parked: true }).then(onBack)
    } else if (loss) {
      setConfirm(true)
    } else {
      onBack()
    }
  }

  const historyBack = useEffectEvent(back)
  useEffect(() => {
    // Back out of the original deck chooser. Returning via the header
    // creates a fresh entry without an open seat.
    if (away || !currentSeat()) {
      return
    }
    const path = location.href
    const pop = () => {
      if (location.href === path && !currentSeat()) {
        historyBack()
      }
    }
    window.addEventListener('popstate', pop)
    return () => window.removeEventListener('popstate', pop)
  }, [away])
  useEffect(() => {
    if (!loss || (keeper && active?.phase === 'building' && !storageError)) {
      return
    }
    const warn = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [loss, keeper, active?.phase, storageError])

  function show(content: ReactNode) {
    // Hide only the editor. Its effects (including auto-pick) pause, while
    // the seat above it can still receive the outstanding worker reply.
    return (
      <>
        <Activity mode={away ? 'hidden' : 'visible'}>
          {frame(content, loss)}
          {confirm && loss && (
            <ConfirmDialog
              title={draft ? 'Discard this draft?' : 'Discard this pool?'}
              text={loss}
              cancel="Keep working"
              confirm={draft ? 'Discard draft' : 'Discard pool'}
              onClose={() => setConfirm(false)}
              onConfirm={() => {
                void (async () => {
                  await keeper?.clear()
                  onBack()
                })()
              }}
            />
          )}
        </Activity>
        {away}
      </>
    )
  }

  if (run?.phase === 'drafting') {
    return show(
      <DraftPickControls
        {...run}
        set={sets.find(({ code }) => code === run.request.packSets?.[run.round])}
        error={storageError ?? error}
        picking={busy}
        onPick={(card, toSideboard) => {
          if (run.pack.some(({ name }) => name === card)) {
            void advance((session) => session.pick(run, card, toSideboard))
          }
        }}
        onClearError={() => setError(null)}
        onLeave={back}
        leaveLabel="Back to table"
      />,
    )
  }

  if (active?.phase === 'building') {
    if (resumed && !index && !failed) {
      return show(<LoadingStatus title="Loading your pool" />)
    }
    const pool = {
      pool: active.pool.map(({ name }) => name),
      suggestedDeck: active.suggestedDeck,
      sidePicks: active.sidePicks,
    }
    return show(
      <div className={styles.buildScreen}>
        <div className={styles.builderContainer}>
          <LimitedDeckBuilder
            pool={active.pool}
            initialSide={draft ? 'mainboard' : 'sideboard'}
            suggestedDeck={active.suggestedDeck}
            sidePicks={active.sidePicks}
            savedRows={saved?.savedRows}
            error={storageError ?? error}
            onBack={back}
            backLabel="Back to table"
            menu={
              keeper && (
                <button type="button" onClick={() => setConfirm(true)}>
                  {draft ? 'Discard draft' : 'Discard pool'}
                </button>
              )
            }
            submitLabel="Use this deck"
            onEdit={async (savedRows) => {
              if (!keeper) {
                return true
              }
              const result = await keeper.save({ ...pool, savedRows, parked: parked.current })
              setStorageError(privateBuildError(result))
              return result !== 'conflict'
            }}
            onSubmit={(mainboard, sideboard) => {
              if (keeper && !keeper.isCurrent()) {
                setError(privateBuildError('conflict'))
                return
              }
              const deck = limitedDeckDetail(
                `table-limited:${crypto.randomUUID()}`,
                name,
                toWebDeckCards(mainboard),
                toWebDeckCards(sideboard),
                index,
              )
              const problem = onChoose(deck)
              if (!problem && keeper) {
                // The relay echoes only the deck name, not a list or a submit ID.
                // Keep the pool available even if this send never reaches the relay.
                parked.current = true
                void keeper.update((kept) => kept && { ...kept, parked: true })
              }
              setError(problem ?? null)
            }}
          />
        </div>
      </div>,
    )
  }

  return show(
    <div className={styles.setupScreen}>
      <div className={styles.titleRow}>
        <h2 className={styles.setupTitle}>{draft ? 'Booster Draft' : 'Sealed Deck'}</h2>
        <Button variant="secondary" onClick={back}>
          Back to table
        </Button>
      </div>
      <p className={styles.rules}>
        {draft
          ? 'Choose the sets for your three packs. You can browse Play and Decks between picks.'
          : 'Open six boosters. You can browse Play and Decks while building your deck.'}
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
          selectedCode={selectedCode}
          loading={!index}
          draftPacks={draft ? packSets : undefined}
          onSelect={chooseSet}
        >
          <Button
            disabled={busy || !selectedCode}
            onClick={() =>
              void advance((session) =>
                draft ? session.startDraft(packSets) : session.startSealed(selectedCode),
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
      {(storageError ?? error) && (
        <p role="alert" className={styles.errorMsg}>
          {storageError ?? error}
        </p>
      )}
    </div>,
  )
}
