/**
 * Settings shared by the app menu and the match controls.
 *
 * Everything in here is a durable viewer preference rather than a game action,
 * which is why it lives behind a menu instead of on the table: you set it once
 * and it persists, so it should not hold permanent space on the play surface.
 */

import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { Modal } from '@shared/ui/Modal'
import { manualTriggerOrder } from '@shared/gameplay-settings'
import { boardAudio } from './audio'
import { useSoundPreferences } from './audio-react'
import { SOUND_DEFAULT_VOLUME, SOUND_VOLUME_STEP } from './sound-cues'
import { createExternalStore } from '@shared/react/create-external-store'
import { boardView, PLAYMATS, type BoardViewSnapshot } from './board-view'
import styles from './BoardSettings.module.css'
import './playmats.css'

const viewExternal = createExternalStore(boardView)

export function useBoardView(): BoardViewSnapshot {
  return useSyncExternalStore(
    viewExternal.subscribe,
    viewExternal.getSnapshot,
    viewExternal.getSnapshot,
  )
}

/** `links`: help links an upright phone lists here instead of in the board's header (BoardSettings.module.css). */
export function BoardSettings({ links }: { links?: ReactNode } = {}) {
  const [open, setOpen] = useState(false)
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

  return (
    <div className={styles.settings} ref={rootRef}>
      <button
        className={styles.trigger}
        aria-label="Board options"
        aria-expanded={open}
        title="Settings"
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

      {open && (
        <div className={styles.menu} role="group" aria-label="Board options">
          {links && (
            <div
              className={styles.links}
              onClick={(event) => {
                if ((event.target as Element).closest('[data-close-options],a')) {
                  rootRef.current?.querySelector('button')?.focus()
                  setOpen(false)
                }
              }}
            >
              {links}
              <div className={styles.rule} />
            </div>
          )}
          <SettingsContent />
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
      <Modal title="Settings" maxWidth="440px" open={open} onClose={() => setOpen(false)}>
        <div className={styles.content}>
          <SettingsContent />
        </div>
      </Modal>
    </>
  )
}

function SettingsContent() {
  const view = useBoardView()
  const sound = useSoundPreferences()
  const manual = useSyncExternalStore(
    manualTriggerOrder.subscribe,
    manualTriggerOrder.snapshot,
    manualTriggerOrder.snapshot,
  )
  return (
    <>
      <section aria-label="Gameplay">
        <h3 className={styles.section}>Gameplay</h3>
        <label className={styles.option}>
          <input
            type="checkbox"
            checked={manual}
            onChange={(event) => manualTriggerOrder.set(event.currentTarget.checked)}
          />
          <span>Manually order triggered abilities</span>
        </label>
        <p className={styles.hint}>
          When off, the game orders simultaneous triggers. Full Control always lets you choose.
        </p>
      </section>
      <section aria-label="Audio">
        <h3 className={styles.section}>Audio</h3>
        <label className={styles.option}>
          <input
            type="checkbox"
            checked={!sound.muted}
            onChange={(event) => boardAudio.setMuted(!event.currentTarget.checked)}
          />
          <span>Sounds</span>
        </label>
        <p className={styles.group}>Sound volume · {Math.round(sound.volume * 100)}%</p>
        <div className={styles.slider}>
          <input
            type="range"
            min={0}
            max={1}
            step={SOUND_VOLUME_STEP}
            value={sound.volume}
            aria-label="Sound volume"
            onChange={(event) => boardAudio.setVolume(Number(event.currentTarget.value))}
          />
          <button
            className={styles.reset}
            onClick={() => boardAudio.setVolume(SOUND_DEFAULT_VOLUME)}
            disabled={sound.volume === SOUND_DEFAULT_VOLUME}
          >
            Reset
          </button>
        </div>
        <div className={styles.choices}>
          <button
            className={styles.choice}
            onClick={() => {
              boardAudio.unlock()
              boardAudio.play(['place'])
            }}
            disabled={sound.muted || sound.volume === 0}
          >
            Test sound
          </button>
        </div>
      </section>
      <section aria-label="Appearance">
        <h3 className={styles.section}>Appearance</h3>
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
        <label className={styles.option}>
          <input
            type="checkbox"
            checked={view.hideCardArt}
            onChange={(event) => boardView.setHideCardArt(event.currentTarget.checked)}
          />
          <span>Hide card art</span>
        </label>
      </section>
    </>
  )
}
