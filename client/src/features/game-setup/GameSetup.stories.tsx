import type { Meta, StoryObj } from '@storybook/react-vite'
import type { ReactNode } from 'react'
import { expect, fn, screen, spyOn, userEvent } from 'storybook/test'
import { pendingStartOffer } from '@engine/runtime/browser-start-gate'
import { featureGates } from '@shared/release/feature-gates'
import { liveRelease } from '@shared/release/live-release'
import { RouterProvider } from '@shared/router'
import noticeStyles from '@shared/ui/BottomNotice.module.css'
import { AppShell } from '@shell/AppShell'
import { ReloadNotice } from '@shell/ReloadNotice'
import { ResumeOffer } from '@shell/ResumeOffer'
import { WhatsNewProvider } from '@features/whats-new/WhatsNewController'
import '@shell/public-theme.css'
import { GameSetup } from './GameSetup'
import { startersFor } from './preconstructed'

type Args = { userAgent: string }

export default {
  title: 'Play/Game setup',
  id: 'play-game-setup',
  parameters: { layout: 'fullscreen' },
  argTypes: { userAgent: { table: { disable: true } } },
  beforeEach: ({ args }) => {
    const agent = spyOn(navigator, 'userAgent', 'get').mockReturnValue(args.userAgent)
    const touch = spyOn(navigator, 'maxTouchPoints', 'get').mockReturnValue(5)
    const real = window.fetch
    const request = spyOn(window, 'fetch').mockImplementation(async (input, init) =>
      String(input) === '/api/friends/availability'
        ? Response.json({ enabled: true })
        : real.call(window, input, init),
    )
    return () => {
      touch.mockRestore()
      agent.mockRestore()
      request.mockRestore()
    }
  },
  render: () => (
    <RouterProvider>
      <div className="public-theme" style={{ height: '100dvh', overflow: 'auto' }}>
        <GameSetup
          playerDeck={startersFor('commander')[0]!}
          onChooseDeck={fn()}
          onShowDeck={fn()}
          onStartDefault={fn()}
          browserAvailability={{ status: 'available' }}
        />
      </div>
    </RouterProvider>
  ),
} satisfies Meta<Args>

type Story = StoryObj<Args>

const IPHONE_SAFARI_26 =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1'

function MatchupPage({ notice }: { notice?: ReactNode }) {
  return (
    <RouterProvider>
      <WhatsNewProvider>
        <div id="app">
          <AppShell>
            <GameSetup
              playerDeck={startersFor('commander').find((deck) => deck.name.startsWith('Giada'))!}
              onChooseDeck={fn()}
              onShowDeck={fn()}
              onStartDefault={fn()}
              browserAvailability={{ status: 'available' }}
            />
          </AppShell>
          {notice}
        </div>
      </WhatsNewProvider>
    </RouterProvider>
  )
}

export const Matchup: Story = {
  args: { userAgent: IPHONE_SAFARI_26 },
  render: () => <MatchupPage />,
}

function mockReloadRequired() {
  const stuck = spyOn(liveRelease, 'snapshot').mockReturnValue(true)
  const release = spyOn(liveRelease, 'check').mockResolvedValue(true)
  const gates = spyOn(featureGates, 'check').mockResolvedValue()
  return () => {
    stuck.mockRestore()
    release.mockRestore()
    gates.mockRestore()
  }
}

function ReloadPage({ savedGame = false }: { savedGame?: boolean }) {
  return (
    <MatchupPage
      notice={
        <div className={noticeStyles.notices} data-play>
          <ReloadNotice />
          {savedGame && <ResumeOffer onDemand />}
        </div>
      }
    />
  )
}

export const ReloadRequired: Story = {
  args: Matchup.args,
  beforeEach: mockReloadRequired,
  render: () => <ReloadPage />,
  parameters: {
    modes: {
      phone: { viewport: { width: 390, height: 844 } },
      narrow: { viewport: { width: 320, height: 700 } },
    },
  },
  play: async () => {
    const notice = screen.getByRole('alert').getBoundingClientRect()
    const message = screen.getByText(/was updated/).getBoundingClientRect()
    const reload = screen.getByRole('button', { name: 'Reload' }).getBoundingClientRect()
    await expect(notice.left).toBeGreaterThan(0)
    await expect(notice.right).toBeLessThan(window.innerWidth)
    await expect(notice.height).toBeLessThanOrEqual(82)
    await expect(reload.left).toBeGreaterThan(message.right)
    await expect(reload.top).toBeLessThan(message.bottom)
    await expect(reload.height).toBeGreaterThanOrEqual(44)
  },
}

export const ReloadWithSavedGame: Story = {
  args: Matchup.args,
  beforeEach: () => {
    const restoreReload = mockReloadRequired()
    const attemptId = 'saved-in-story'
    const saved = spyOn(pendingStartOffer, 'snapshot').mockReturnValue({
      status: 'ready',
      saved: {
        attemptId,
        config: { attemptId, matchId: attemptId, gameType: 'commander' },
        startedAt: 0,
        savedAt: 0,
        turn: 3,
        checkpoint: null,
        inputs: [],
      },
    })
    return () => {
      saved.mockRestore()
      restoreReload()
    }
  },
  render: () => <ReloadPage savedGame />,
}

export const IphoneSafari26: Story = {
  args: { userAgent: IPHONE_SAFARI_26 },
  parameters: { modes: { phone: { viewport: { width: 390, height: 844 } } } },
  play: async () => {
    await expect(screen.getByText(/Updating to iOS 27 helps/)).toBeVisible()
  },
}

export const IpadSafari26: Story = {
  args: {
    userAgent:
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1',
  },
  parameters: { modes: { tablet: { viewport: { width: 820, height: 1180 } } } },
  play: async () => {
    await expect(screen.getByText(/update to iPadOS 27, that helps/)).toBeVisible()
  },
}

const fourPlayers: Story['play'] = async () => {
  const install = { name: /Add to Home Screen/ }
  await expect(screen.queryByRole('button', install)).toBeNull()
  await userEvent.click(screen.getByRole('button', { name: 'Four players' }))
  await expect(screen.getByText(/improving the four-player board/)).toBeVisible()
  await userEvent.click(screen.getByRole('button', install))
  await expect(await screen.findByRole('dialog', { name: 'Install Forge' })).toBeVisible()
  await userEvent.click(screen.getByRole('button', { name: 'Close' }))
  await expect(screen.getByRole('button', { name: 'Start game' })).toBeEnabled()
}

export const FourPlayersOnAPhone: Story = {
  args: {
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.0 Mobile/15E148 Safari/604.1',
  },
  parameters: { modes: { phone: { viewport: { width: 390, height: 844 } } } },
  play: fourPlayers,
}

export const FourPlayersOnATablet: Story = {
  args: {
    userAgent:
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.0 Mobile/15E148 Safari/604.1',
  },
  parameters: { modes: { tablet: { viewport: { width: 820, height: 1180 } } } },
  play: fourPlayers,
}

/** Only the four-player game is slow in Firefox, so a duel says nothing. */
export const FirefoxFourPlayers: Story = {
  args: {
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:146.0) Gecko/20100101 Firefox/146.0',
  },
  play: async () => {
    await expect(screen.queryByText(/slower in Firefox/)).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Four players' }))
    await expect(screen.getByText(/slower in Firefox/)).toBeVisible()
  },
}
