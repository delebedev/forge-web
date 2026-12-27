/**
 * Container for the limited (draft/sealed) surface: set-picker setup screen,
 * live phase transitions, deck build, and hand-off into a GRE match. Mounted
 * by `LimitedRoute`, which supplies the callbacks that read saved courses and
 * start games through `greSession`.
 */

import { useEffect, useRef, useState } from 'react'
import type { SealedSet } from '@shared/api/contracts'
import { loadCardIndex } from '@shared/cards/card-index'
import { draftStore } from '@features/limited/draft-store'
import { sealedStore } from '@features/limited/sealed-store'
import { useRouter } from '@shared/router'
import { draftPackSets, type LimitedMatchLaunch } from './course'
import { useDraftSnapshot, useSealedSnapshot } from './limited-stores'
import { DraftPicking } from './draft/DraftPicking'
import { LimitedDeckBuilder } from './LimitedDeckBuilder'
import { SetGuide, GuideButton } from './SetGuide'
import {
  COURSE_MAX_WINS,
  COURSE_MAX_LOSSES,
  draftSelectionKey,
  type DraftPackSets,
} from '@shared/api/course-records'
import { SetPicker } from './SetPicker'
import { defaultDraftSet } from './draft-art'
import { SavedPools } from './SavedPools'
import { cx } from '@shared/react/cx'
import { Modal } from '@shared/ui/Modal'
import { Button } from '@shared/ui/Button'
import styles from './LimitedView.module.css'

const CONFIG = {
  draft: {
    title: 'Booster Draft',
    subtitle: '',
    startLabel: 'Start Draft',
    startingLabel: 'Starting draft...',
    connectingLabel: 'Starting draft...',
    initialSide: 'mainboard' as const,
    formats: ['draft'] as string[],
    finishedLabel: 'Draft Complete',
    newLabel: 'New Draft',
  },
  sealed: {
    title: 'Sealed Deck',
    subtitle: 'Open 6 booster packs and build a 40-card deck',
    startLabel: 'Open Packs',
    startingLabel: 'Opening packs...',
    connectingLabel: 'Opening booster packs...',
    initialSide: 'sideboard' as const,
    formats: ['sealed'] as string[],
    finishedLabel: 'Sealed Complete',
    newLabel: 'New Sealed',
  },
} as const

export function LimitedView({
  mode,
  previousGameNotice = null,
  onPlaySaved,
  onPlayMatch,
  onEditSaved,
}: {
  mode: 'draft' | 'sealed'
  /** Why the player's last game is not running; the setup screen says so. */
  previousGameNotice?: string | null
  onPlaySaved?: (eventName: string) => Promise<void>
  onPlayMatch?: (launch: LimitedMatchLaunch, mode: 'draft' | 'sealed') => Promise<void>
  onEditSaved?: (eventName: string) => void
}) {
  // Rules of hooks: both snapshots are read unconditionally, then the active
  // one is picked by `mode`.
  const draft = useDraftSnapshot()
  const sealed = useSealedSnapshot()
  const router = useRouter()
  const store = mode === 'draft' ? draftStore : sealedStore
  const active = mode === 'draft' ? draft : sealed
  const submitting = active.submitting

  const cfg = CONFIG[mode]
  const { phase, pool, error } = active

  const [sets, setSets] = useState<SealedSet[]>([])
  const [sealedChoice, setSealedChoice] = useState('NEO')
  const [draftChoice, setDraftChoice] = useState<[string, string?, string?]>()
  const [day] = useState(() => Math.floor(Date.now() / 86400000))
  const [history, setHistory] = useState<Awaited<ReturnType<typeof draftStore.draftHistory>>>()
  const [historyVersion, setHistoryVersion] = useState(0)
  const unfinished = history?.unfinished ?? []
  const defaultPacks = draftPackSets(history ? defaultDraftSet(sets, history, day) : '')
  const [packA, packB = packA, packC = packA] = draftChoice ?? defaultPacks
  const packSets: DraftPackSets = [packA, packB, packC]
  const selectedSetCode = mode === 'draft' ? packSets[0] : sealedChoice
  const draftKey = draftSelectionKey(packSets)
  const [loadingSets, setLoadingSets] = useState(true)
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  const [starting, setStarting] = useState(false)
  const [enteringGame, setEnteringGame] = useState(false)

  // Resume an in-progress build whenever the sealed tab becomes the active
  // one. The draft/sealed tabs swap this component's props without remounting
  // it, so checking only on mount would skip the resume for anyone who lands
  // on draft first and switches over. A draft resumes when its set is started,
  // so the picker opens on the set of the account's unfinished draft.
  useEffect(() => {
    if (mode === 'sealed' && sealedStore.phase === 'idle') {
      void sealedStore.tryResume()
    }
  }, [mode])

  useEffect(() => {
    if (mode === 'draft' && phase === 'idle') {
      let current = true
      void draftStore.draftHistory().then((result) => {
        if (current) {
          setHistory(result)
        }
      })
      return () => {
        current = false
      }
    }
    return undefined
  }, [mode, phase, historyVersion])

  const mounted = useRef(false)
  useEffect(() => {
    if (mounted.current) {
      return
    }
    mounted.current = true

    void (async () => {
      try {
        const { sets } = await loadCardIndex()
        setSets(sets)
      } catch (err) {
        console.warn('[limited] Failed to fetch sets', err)
      } finally {
        setLoadingSets(false)
      }
    })()
  }, [])

  const launch = active.matchLaunch
  useEffect(() => {
    if (!onPlayMatch || enteringGame || phase !== 'playing' || !launch) {
      return
    }
    setEnteringGame(true)
    setLimitedError(null)
    void onPlayMatch(launch, mode).catch((err) => {
      setLimitedError(err instanceof Error ? err.message : 'Failed to start game')
      setEnteringGame(false)
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [launch, phase, mode])

  async function handleStart(): Promise<void> {
    if (starting) {
      return
    }
    setStarting(true)
    if (mode === 'draft') {
      await draftStore.startDraft(packSets)
    } else {
      await sealedStore.startSealed(selectedSetCode)
    }
    setStarting(false)
  }

  function chooseSet(code: string, slot?: number): void {
    if (mode === 'sealed') {
      setSealedChoice(code)
      return
    }
    if (slot === undefined) {
      setDraftChoice([code])
      return
    }
    // Until B or C is chosen, that slot follows A in a single-set setup.
    const previous = draftChoice ?? (draftKey === packA ? [packA] : packSets)
    const next: [string, string?, string?] = [...previous]
    next[slot] = code
    setDraftChoice(next)
  }

  async function handleRestartDraft(): Promise<void> {
    if (starting) {
      return
    }
    setStarting(true)
    try {
      await draftStore.restartInterruptedDraft()
    } finally {
      setStarting(false)
    }
  }

  function handleReset(): void {
    if (submitting || enteringGame) {
      return
    }
    if (mode === 'draft') {
      void draftStore.discardDraft()
    } else {
      store.reset()
    }
  }

  function handleBack(): void {
    if (submitting || enteringGame) {
      return
    }
    store.reset()
  }

  async function handleSubmitDeck(mainboard: string[], sideboard: string[]): Promise<void> {
    if (enteringGame) {
      return
    }
    setLimitedError(null)
    if (mode === 'draft') {
      void draftStore.submitDeck(mainboard, sideboard)
    } else {
      void sealedStore.submitDeck(mainboard, sideboard)
    }
  }

  function setLimitedError(message: string | null): void {
    if (mode === 'draft') {
      draftStore.setError(message)
    } else {
      sealedStore.setError(message)
    }
  }

  function refreshDraftHistory(): void {
    setHistory(undefined)
    setHistoryVersion((version) => version + 1)
  }

  function switchMode(newMode: 'draft' | 'sealed'): void {
    if (newMode === mode) {
      return
    }
    router.navigate(`/play/limited?mode=${newMode}`)
  }

  const selected = sets.find((set) => set.code === selectedSetCode)
  const currentPackCode = draft.packSets?.[draft.round] ?? draft.set
  const draftSet = sets.find((set) => set.code === currentPackCode)
  const canStart =
    mode === 'draft'
      ? packSets.every((code) => sets.some((set) => set.code === code))
      : Boolean(selected)
  let startLabel: string = cfg.startLabel
  if (mode === 'draft') {
    if (unfinished.includes(draftKey)) {
      startLabel = 'Resume draft'
    } else if (history?.editable.includes(draftKey)) {
      startLabel = 'Edit deck'
    }
  }
  if (phase === 'idle') {
    return (
      <div className={styles.setupScreen}>
        {previousGameNotice && <p role="status">{previousGameNotice}</p>}
        <div className={styles.titleRow}>
          <h2 className={styles.setupTitle}>{cfg.title}</h2>
          <div className={styles.modeToggle}>
            {(['draft', 'sealed'] as const).map((item) => (
              <button
                key={item}
                className={cx(styles.modeTab, mode === item && styles.active)}
                type="button"
                aria-pressed={mode === item}
                onClick={() => switchMode(item)}
              >
                {item === 'draft' ? 'Draft' : 'Sealed'}
              </button>
            ))}
          </div>
        </div>
        <div className={styles.rules}>
          {mode === 'draft' ? (
            <>
              <span>3 packs</span>
              <span>7 bot drafters</span>
              <span>40-card deck</span>
              <span>
                Play to {COURSE_MAX_WINS} wins or {COURSE_MAX_LOSSES} losses
              </span>
            </>
          ) : (
            cfg.subtitle
          )}
        </div>
        <section aria-label={cfg.newLabel}>
          <SetPicker
            sets={sets}
            selectedCode={selectedSetCode}
            unfinished={mode === 'draft' ? unfinished : undefined}
            loading={loadingSets || (mode === 'draft' && !history)}
            draftPacks={mode === 'draft' ? packSets : undefined}
            onSelect={chooseSet}
          >
            <Button onClick={() => void handleStart()} disabled={starting || !canStart}>
              {starting ? cfg.startingLabel : startLabel}
            </Button>
          </SetPicker>
        </section>
        {!loadingSets && !sets.length && (
          <p role="alert">Couldn’t load the set catalog. Reload to try again.</p>
        )}
        {onPlaySaved && onEditSaved && (
          <SavedPools
            sets={sets}
            formats={cfg.formats}
            onplay={onPlaySaved}
            onedit={onEditSaved}
            onDeleted={mode === 'draft' ? refreshDraftHistory : undefined}
          />
        )}
        {selected && mode === 'draft' && <SetGuide key={selected.code} set={selected} />}
        {error && <div className={styles.errorMsg}>{error}</div>}
      </div>
    )
  }

  if (phase === 'interrupted') {
    return (
      <section className={styles.setupScreen} aria-label="Interrupted draft">
        <h2 className={styles.setupTitle}>Draft interrupted</h2>
        <p className={styles.setupSubtitle}>
          The card catalog changed since this draft started, so its remaining picks cannot continue.
          Starting a new draft discards this draft and its pool.
        </p>
        <ul aria-label="Saved draft pool">
          {pool.map((card, index) => (
            <li key={`${card.name}-${index}`}>{card.name}</li>
          ))}
        </ul>
        {error && <p role="alert">{error}</p>}
        <Button disabled={starting} onClick={() => void handleRestartDraft()}>
          {starting ? 'Starting draft...' : 'Discard and start new draft'}
        </Button>
      </section>
    )
  }

  if (phase === 'connecting') {
    return (
      <div className={styles.phaseMessage}>
        <h2>{selected?.name}</h2>
        <div className={styles.spinner} />
        <p className={styles.connectingLabel}>{cfg.connectingLabel}</p>
      </div>
    )
  }

  if (phase === 'drafting') {
    return <DraftPicking set={draftSet} />
  }

  if (phase === 'deck_build') {
    return (
      <div className={styles.buildScreen}>
        <Modal
          open={confirmDiscard}
          title="Discard this draft?"
          maxWidth="480px"
          onClose={() => setConfirmDiscard(false)}
        >
          <div className={styles.discard}>
            <p>
              You’ll lose the pool and game record for{' '}
              {draft.packSets?.join(' / ') ?? draftSet?.name ?? draft.set}.
            </p>
            <Button variant="secondary" onClick={() => setConfirmDiscard(false)}>
              Keep draft
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                setConfirmDiscard(false)
                handleReset()
              }}
            >
              Discard draft
            </Button>
          </div>
        </Modal>
        <div className={styles.builderContainer}>
          <LimitedDeckBuilder
            onBack={handleBack}
            actions={
              mode === 'draft' && !draft.packSets && <GuideButton set={draftSet} pool={pool} />
            }
            menu={
              <button
                type="button"
                onClick={mode === 'draft' ? () => setConfirmDiscard(true) : handleReset}
              >
                {cfg.newLabel}
              </button>
            }
            pool={pool}
            suggestedDeck={mode === 'draft' ? draft.suggestedDeck : undefined}
            savedDeck={mode === 'draft' ? draft.savedDeck : sealed.savedDeck}
            sidePicks={mode === 'draft' ? draft.sidePicks : undefined}
            initialSide={cfg.initialSide}
            error={error}
            submitting={submitting}
            onSubmit={(m, s) => void handleSubmitDeck(m, s)}
          />
        </div>
      </div>
    )
  }

  if (phase === 'playing') {
    return (
      <div className={styles.phaseMessage}>
        <h2>Game Time</h2>
        <p>Transitioning to GRE match</p>
      </div>
    )
  }

  // phase === 'finished'
  return (
    <div className={styles.phaseMessage}>
      <h2>{cfg.finishedLabel}</h2>
      <button className={styles.actionBtn} type="button" onClick={handleReset}>
        {cfg.newLabel}
      </button>
    </div>
  )
}
