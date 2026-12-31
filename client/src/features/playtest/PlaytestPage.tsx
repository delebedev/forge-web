import { useLayoutEffect, useRef, useState, type MouseEvent } from 'react'
import { saveStoredDeck } from '@engine/runtime/gre-launch'
import { ImportedDeckReview } from '@features/decks/ImportedDeckReview'
import { useDeckListImport, type OpenedDeckList } from '@features/decks/use-deck-list-import'
import type { DeckDetail } from '@shared/api/contracts'
import { COMMANDER_DECKS } from '@features/game-setup/preconstructed'
import { setupPath } from '@features/game-setup/setup-game-start'
import { commanderFormat } from '@features/game-setup/deck-size'
import { SiteHeader } from '@shell/SiteHeader'
import { cardPicture } from '@shared/cards/card-picture'
import { scryfallUrl } from '@shared/cards/scryfall'
import { STORAGE_KEY_GAME_PLAYER } from '@shared/home'
import { trackSetupDeckSelected } from '@shared/observability/analytics'
import { useRouter } from '@shared/router'
import { Button } from '@shared/ui/Button'
import { TextArea } from '@shared/ui/Field'
import { PLAYTEST_ACCESS, PLAYTEST_HEADING, PLAYTEST_HELP, PLAYTEST_INTRO } from './playtest-copy'
import lookout from './lookout.webp'
import styles from './PlaytestPage.module.css'

const EXAMPLE_LIST = '1 Giada, Font of Hope\n1 Archangel of Thune\n1 Serra Paragon'
const STARTER = COMMANDER_DECKS.find(({ name }) => name === 'Giada - Angel Tribal')!
// Giada's default image can be a landscape art card. Use the playable SNC 14 face.
const GIADA_FACE =
  'https://cards.scryfall.io/normal/front/b/a/bae077bd-fc8d-44d7-8c75-8dc8699c168e.jpg'

export function PlaytestPage() {
  const { navigate } = useRouter()
  const [opened, setOpened] = useState<OpenedDeckList>()
  const reviewing = useRef(false)
  const { text, change, message, busy, field, submit, forget } = useDeckListImport({
    source: 'playtest',
    onOpened(list) {
      history.pushState(history.state, '')
      reviewing.current = true
      setOpened(list)
    },
  })
  useLayoutEffect(() => {
    function back() {
      reviewing.current = false
      setOpened(undefined)
    }
    window.addEventListener('popstate', back)
    return () => {
      reviewing.current = false
      window.removeEventListener('popstate', back)
    }
  }, [])

  function close() {
    if (reviewing.current) {
      reviewing.current = false
      history.back()
    }
  }

  function choose(deck: DeckDetail, source: 'imported' | 'starter') {
    if (source === 'imported' && !reviewing.current) {
      return
    }
    reviewing.current = false
    const commander = commanderFormat(deck)
    trackSetupDeckSelected({
      source,
      format: commander ? 'commander' : 'constructed',
      deckId: deck.id,
    })
    saveStoredDeck(STORAGE_KEY_GAME_PLAYER, deck)
    navigate(setupPath(deck, true), source === 'imported')
  }

  function follow(event: MouseEvent<HTMLAnchorElement>) {
    if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      return
    }
    event.preventDefault()
    navigate(event.currentTarget.getAttribute('href')!)
  }

  return (
    <div className={`public-theme ${styles.page}`}>
      <img className={styles.illustration} src={lookout} alt="" />
      <SiteHeader className={styles.header} onNavigate={follow}>
        <nav className="site-header-links" aria-label="Main navigation">
          <a href="/commander" onClick={follow}>
            Commander
          </a>
          <a href="/about" onClick={follow}>
            About
          </a>
        </nav>
      </SiteHeader>
      <main className={styles.scroll}>
        <div className={styles.main}>
          <section className={styles.importer} aria-labelledby="playtest-title">
            <h1 id="playtest-title">{PLAYTEST_HEADING}</h1>
            <p className={styles.intro}>{PLAYTEST_INTRO}</p>
            <form
              className={styles.form}
              onSubmit={(event) => {
                event.preventDefault()
                void submit(text.trim() ? text : undefined, 'button')
              }}
            >
              <TextArea
                className={styles.field}
                aria-label="Deck list"
                ref={field}
                rows={4}
                placeholder={EXAMPLE_LIST}
                value={text}
                readOnly={busy}
                spellCheck={false}
                autoCapitalize="off"
                autoComplete="off"
                aria-describedby="playtest-help"
                onChange={(event) => change(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && text.trim()) {
                    event.preventDefault()
                    void submit(text, 'shortcut')
                  }
                }}
                onPaste={(event) => {
                  const { selectionStart, selectionEnd, value } = event.currentTarget
                  if (value.trim() && (selectionStart !== 0 || selectionEnd !== value.length)) {
                    return
                  }
                  event.preventDefault()
                  void submit(event.clipboardData.getData('text/plain'), 'shortcut')
                }}
              />
              <p
                id="playtest-help"
                className={`rr-mask ${styles.help}`}
                data-error={message && !message.hint ? true : undefined}
                role={message ? 'alert' : undefined}
              >
                {message?.text ?? PLAYTEST_HELP}
              </p>
              <Button className={styles.paste} type="submit" disabled={busy}>
                {!busy && !text.trim() && (
                  <svg
                    aria-hidden="true"
                    width="18"
                    height="18"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.7"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <rect x="8" y="3" width="8" height="4" rx="1.5" />
                    <path d="M8 5H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2M8 12h8m-8 4h5" />
                  </svg>
                )}
                {busy ? 'Opening deck…' : text.trim() ? 'Review deck' : 'Paste deck list'}
              </Button>
            </form>
            <p className={styles.access}>{PLAYTEST_ACCESS}</p>
          </section>
          <button
            type="button"
            className={styles.starter}
            onClick={() => choose(STARTER, 'starter')}
            disabled={busy}
          >
            <span className={styles.cards} aria-hidden="true">
              {[
                scryfallUrl({ name: 'Archangel of Thune' }),
                GIADA_FACE,
                scryfallUrl({ name: 'Serra Paragon' }),
              ].map((face) => (
                <img
                  key={face}
                  src={cardPicture(face)}
                  width="488"
                  height="680"
                  decoding="async"
                  alt=""
                />
              ))}
            </span>
            <span className={styles.starterDetails}>
              <span className={styles.starterName}>Commander starter</span>
              <span className={styles.starterAction}>
                Try Giada’s Angels <span aria-hidden="true">→</span>
              </span>
            </span>
          </button>
        </div>
        <footer className={styles.footer}>
          Not affiliated with or endorsed by Wizards of the Coast.
        </footer>
      </main>
      {opened && (
        <ImportedDeckReview
          opened={opened}
          back="Playtest"
          onBack={close}
          onPlay={(deck) => choose(deck, 'imported')}
          onChange={setOpened}
          onDeleted={() => forget(opened)}
        />
      )}
    </div>
  )
}
