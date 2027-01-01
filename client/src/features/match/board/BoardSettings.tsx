import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { useOfflineFiles } from '@shared/pwa/use-offline-files'
import { Modal } from '@shared/ui/Modal'
import { manualTriggerOrder } from '@shared/gameplay-settings'
import { boardAudio } from './audio'
import { useSoundPreferences } from './audio-react'
import { SOUND_VOLUME_STEP } from './sound-cues'
import { createExternalStore } from '@shared/react/create-external-store'
import { boardView, PLAYMATS, type BoardViewSnapshot } from './board-view'
import styles from './BoardSettings.module.css'
import './playmats.css'
import { Button } from '@shared/ui/Button'
import { Segmented } from '@shared/ui/Segmented'
import { OptionRow } from './OptionRow'

const viewExternal = createExternalStore(boardView)

export function useBoardView(): BoardViewSnapshot {
  return useSyncExternalStore(
    viewExternal.subscribe,
    viewExternal.getSnapshot,
    viewExternal.getSnapshot,
  )
}

/** Match commands surround the shared Settings entry. */
export function BoardSettings({
  links,
}: { links?: ReactNode | ((entry: ReactNode) => ReactNode) } = {}) {
  const [open, setOpen] = useState(false)
  const [panel, showPanel] = useState(false)
  const rootRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!open) {
      return
    }
    function onPointerDown(event: PointerEvent) {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false)
      }
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape' && !document.querySelector('dialog:modal')) {
        event.preventDefault()
        rootRef.current?.querySelector('button')?.focus()
        setOpen(false)
      }
    }
    window.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [open])

  const entry = (
    <OptionRow data-close-options aria-haspopup="dialog" onClick={() => showPanel(true)} next>
      Settings
    </OptionRow>
  )
  return (
    <div className={styles.settings} ref={rootRef}>
      <button
        className={styles.trigger}
        aria-label="Game menu"
        aria-expanded={open}
        title="Game menu"
        onClick={() => setOpen((wasOpen) => !wasOpen)}
      >
        <svg
          aria-hidden="true"
          width="24"
          height="24"
          viewBox="0 0 24 24"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
        >
          <path d="M4 6h16M4 12h16M4 18h16" />
        </svg>
      </button>

      {panel && <Panel close={() => showPanel(false)} />}
      {open && (
        <div className={styles.menu} role="group" aria-label="Game menu">
          <div
            className={styles.links}
            onClick={(event) => {
              if ((event.target as Element).closest('[data-close-options],a')) {
                rootRef.current?.querySelector('button')?.focus()
                setOpen(false)
              }
            }}
          >
            {typeof links === 'function' ? (
              links(entry)
            ) : (
              <>
                {links}
                {entry}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

export function SettingsButton() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        className={styles.openSettings}
        onClick={() => setOpen(true)}
      >
        Settings
      </button>
      {open && <Panel close={() => setOpen(false)} />}
    </>
  )
}

const sections = { sound: 'Sound & board', gameplay: 'Gameplay', device: 'This device' } as const
function Panel({ close }: { close: () => void }) {
  const [section, select] = useState<keyof typeof sections>('sound')
  const view = useBoardView()
  const sound = useSoundPreferences()
  const manual = useSyncExternalStore(manualTriggerOrder.subscribe, manualTriggerOrder.snapshot)
  return (
    <Modal zIndex={500} title="Settings" compact open onClose={close}>
      <div className={styles.prefs}>
        <nav aria-label="Settings sections">
          <Segmented
            navigation
            label="Settings"
            value={section}
            options={sections}
            onChange={select}
          />
        </nav>
        <section key={section}>
          {section === 'sound' ? (
            <>
              <div className={styles.row}>
                <label>
                  <input
                    type="checkbox"
                    checked={!sound.muted}
                    onChange={() => boardAudio.setMuted(!sound.muted)}
                  />{' '}
                  Sounds
                </label>
                <input
                  aria-label="Sound volume"
                  type="range"
                  min={0}
                  max={1}
                  step={SOUND_VOLUME_STEP}
                  value={sound.volume}
                  onChange={(e) => boardAudio.setVolume(+e.currentTarget.value)}
                />
                <output>{Math.round(sound.volume * 100)}%</output>
                <Button
                  variant="secondary"
                  size="compact"
                  disabled={sound.muted || !sound.volume}
                  onClick={() => {
                    boardAudio.unlock()
                    boardAudio.play(['place'])
                  }}
                >
                  Test
                </Button>
              </div>
              <fieldset className="playmat-picker">
                <legend>Playmat</legend>
                {PLAYMATS.map((name) => (
                  <label key={name}>
                    <input
                      type="radio"
                      name="playmat"
                      checked={view.playmat === name}
                      onChange={() => boardView.setPlaymat(name)}
                    />
                    <span data-playmat={name} />
                    {name}
                  </label>
                ))}
              </fieldset>
              <label>
                <input
                  type="checkbox"
                  checked={!view.hideCardArt}
                  onChange={() => boardView.setHideCardArt(!view.hideCardArt)}
                />{' '}
                Show card art
              </label>
            </>
          ) : section === 'gameplay' ? (
            <>
              <h3>Triggered abilities</h3>
              <p>When several abilities trigger together, who chooses their order?</p>
              <Segmented
                label="Trigger order"
                value={manual ? 'me' : 'auto'}
                options={{ auto: 'Automatic', me: 'I choose' }}
                onChange={(v) => manualTriggerOrder.set(v === 'me')}
              />
              <p>With Full control on, you always choose.</p>
            </>
          ) : (
            <DeviceSettings />
          )}
        </section>
      </div>
    </Modal>
  )
}

function DeviceSettings() {
  const { status, download, prepare } = useOfflineFiles()
  const saving = download === 'saving'
  const [saved, setSaved] = useState<string>()
  useEffect(() => {
    let open = true
    void Promise.all([
      import('@features/decks/browser-decks').then(
        ({ BrowserDecks }) => new BrowserDecks().list().length,
      ),
      import('@engine/runtime/saved-match').then(({ savedMatches }) => savedMatches.hasSave()),
      import('@features/table/owned-save').then(({ hasSavedTable }) => hasSavedTable()),
    ])
      .then(([decks, solo, table]) => {
        if (open) {
          setSaved(
            [
              decks === 1 ? '1 deck' : decks + ' decks',
              solo && '1 solo game',
              table && 'Table access',
            ]
              .filter(Boolean)
              .join(' · '),
          )
        }
      })
      .catch(() => {
        if (open) {
          setSaved('Storage unavailable')
        }
      })
    return () => {
      open = false
    }
  }, [])
  return (
    <>
      <h3>Offline play</h3>
      <p role="status">
        {!status
          ? 'Checking this device…'
          : status === 'unavailable'
            ? 'Offline play is unavailable in this browser.'
            : status === 'ready'
              ? 'Ready on this device.'
              : status === 'refresh-needed'
                ? 'Update available. Finish saved games first. Older games may need internet after the update.'
                : 'Save the game files on this device.'}
      </p>
      {status && status !== 'unavailable' && status !== 'ready' && (
        <div className={styles.row}>
          <Button size="compact" disabled={saving} onClick={() => void prepare()}>
            {saving ? 'Downloading…' : status === 'refresh-needed' ? 'Update' : 'Download'}
          </Button>
          <small>About 25 MB</small>
        </div>
      )}
      {download === 'failed' && (
        <p role="alert">Download failed. Check your connection and free space, then try again.</p>
      )}
      <p>Card art and account decks still need internet.</p>
      <div className={styles.saved}>
        <b>Saved in this browser</b>
        <span>{saved ?? 'Checking…'}</span>
      </div>
    </>
  )
}
