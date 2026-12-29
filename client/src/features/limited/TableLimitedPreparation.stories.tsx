import '@shell/public-theme.css'
import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, screen, userEvent, waitFor } from 'storybook/test'
import { installCardIndexForTest } from '@shared/cards/card-index'
import { testCardIndex } from '@shared/cards/card-index-test-fixtures'
import { limitedSets, LimitedStoryFrame } from './Limited.stories.fixtures'
import { TableLimitedPreparation } from './TableLimitedPreparation'
import type { LimitedEngine } from './limited-engine'

function draftEngine() {
  const manual = Promise.withResolvers<void>()
  const auto = Promise.withResolvers<void>()
  const cards = ['Forest', 'Mountain', 'Island', 'Plains']
  const draft = fn<LimitedEngine['draft']>(async ({ picks }) => {
    if (picks.length === 1) {
      await manual.promise
    }
    if (picks.length === 2) {
      await auto.promise
    }
    return {
      packNumber: 0,
      pickNumber: picks.length,
      pool: picks,
      pack: cards.slice(picks.length),
      recommendation: picks.length < 3 ? cards[picks.length] : null,
      complete: false,
    }
  })
  const engine: LimitedEngine = {
    catalogVersion: async () => 'test',
    draft,
    completeDraft: fn(),
    sealed: fn(),
    release: fn(),
  }
  return { engine, manual, auto }
}

function Seat({ engine }: { engine: LimitedEngine }) {
  const [away, setAway] = useState(false)
  const [done, setDone] = useState(false)
  return (
    <LimitedStoryFrame>
      {done ? (
        'At the table'
      ) : (
        <>
          <button onClick={() => setAway(!away)}>{away ? 'Return' : 'Browse'}</button>
          <TableLimitedPreparation
            mode="draft"
            createEngine={() => engine}
            frame={(content) => content}
            away={away && <p>Browsing</p>}
            onBack={() => setDone(true)}
            onChoose={() => undefined}
          />
        </>
      )}
    </LimitedStoryFrame>
  )
}

const meta = {
  title: 'Play/Table/Limited preparation',
  id: 'play-table-preparation',
  loaders: [() => draftEngine()],
  beforeEach: () => {
    installCardIndexForTest(testCardIndex([], limitedSets))
    return () => installCardIndexForTest(null)
  },
  render: (_, { loaded }) => <Seat engine={loaded['engine'] as LimitedEngine} />,
} satisfies Meta
export default meta

const press = async (name: string) => userEvent.click(await screen.findByRole('button', { name }))
const warned = () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }))

export const Browsing: StoryObj<typeof meta> = {
  play: async ({ loaded }) => {
    const { engine, manual, auto } = loaded as ReturnType<typeof draftEngine>
    await press('Customize packs')
    await userEvent.click(screen.getByRole('button', { name: /Pack B/ }))
    await userEvent.click(screen.getByRole('button', { name: /Tarkir: Dragonstorm/ }))
    await press('Browse')
    await press('Return')
    await expect(screen.getByRole('group', { name: 'Draft boosters' })).toHaveTextContent(
      'Tarkir: Dragonstorm',
    )
    await expect(warned()).toBe(false)
    await press('Start Draft')
    await press('Pick to sideboard')
    await press('Forest')
    await press('Browse')
    await expect(warned()).toBe(true)
    manual.resolve()
    await screen.findByText('Pick 2')
    await press('Return')
    await expect(screen.getByRole('complementary', { name: 'Draft pool' })).toHaveTextContent(
      /Sideboard.*Forest/,
    )
    await expect(engine.draft).toHaveBeenCalledTimes(2)

    await press('Auto-pick draft')
    await waitFor(() => expect(engine.draft).toHaveBeenCalledTimes(3))
    await press('Browse')
    auto.resolve()
    await screen.findByText('Pick 3')
    await expect(engine.draft).toHaveBeenCalledTimes(3)
    await press('Return')
    await screen.findByText('Pick 4')
    await expect(engine.draft).toHaveBeenCalledTimes(4)
    await expect(warned()).toBe(true)
    await press('Back to table')
    await press('Discard draft')
    await expect(warned()).toBe(false)
  },
}

export const Retry: StoryObj<typeof meta> = {
  play: async ({ loaded }) => {
    const { engine } = loaded as ReturnType<typeof draftEngine>
    const start = Promise.withResolvers<string>()
    const version = engine.catalogVersion
    engine.catalogVersion = () => start.promise
    await press('Start Draft')
    await press('Back to table')
    await screen.findByRole('dialog')
    start.reject(new Error('Could not start'))
    await screen.findByText('Could not start')
    await expect(warned()).toBe(false)
    engine.catalogVersion = version
    await press('Start Draft')
    await screen.findByText('Pick 1')
    await expect(screen.queryByRole('dialog')).toBeNull()
  },
}
