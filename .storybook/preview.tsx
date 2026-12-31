import type { Preview } from '@storybook/react-vite'
import { expect } from 'storybook/test'
import '../client/src/app/app.css'
import '../client/src/shared/cards/mana.css'
import './preview.css'
import { DevicePreview, simulateInstallation } from './device-preview'
import { deviceProfile, deviceViews, viewportOptions } from './device-profiles.mts'
import { setCardPicturesHidden } from '../client/src/shared/cards/card-picture'

const productRequests: string[] = []
// The account store asks who is signed in as soon as it is imported, and the match store imports it.
const SESSION_CHECK = '/api/auth/me'

let restoreInstallation: (() => void) | undefined

function selectedProfile({
  globals,
  viewMode,
}: {
  globals: Record<string, unknown>
  viewMode: string
}) {
  if (viewMode === 'docs') {
    return
  }
  const viewport = globals['viewport'] as { value?: string; isRotated?: boolean } | undefined
  return deviceProfile(
    String(globals['deviceProfile'] ?? (viewport?.isRotated ? '' : viewport?.value)),
  )
}

const preview: Preview = {
  beforeAll: () => {
    const fetch = window.fetch
    window.fetch = (input, init) => {
      const url = input instanceof Request ? input.url : String(input)
      const { pathname } = new URL(url, window.location.href)
      if (pathname.startsWith('/api/') && pathname !== SESSION_CHECK) {
        productRequests.push(url)
      }
      return fetch.call(window, input, init)
    }
    return () => {
      window.fetch = fetch
    }
  },
  afterEach: async () => {
    await expect(productRequests).toEqual([])
  },
  loaders: [
    (context) => {
      // A toolbar change remounts the story against the chosen installation state.
      restoreInstallation?.()
      restoreInstallation = simulateInstallation(selectedProfile(context))
      return {}
    },
  ],
  tags: ['autodocs'],
  globalTypes: {
    deviceProfile: {},
    deviceOffset: {},
    deviceView: {
      toolbar: {
        icon: 'browser',
        title: 'Device view',
        items: deviceViews.map((value) => ({
          value,
          title: value[0].toUpperCase() + value.slice(1),
        })),
      },
    },
    deviceCutout: {
      toolbar: {
        icon: 'transfer',
        title: 'Phone cutout',
        items: [
          { value: 'left', title: 'Cutout on left' },
          { value: 'right', title: 'Cutout on right' },
        ],
      },
    },
    castingVariant: {},
    selectionVariant: {},
    numericInputVariant: {},
    cardFaceSize: { description: 'Card size used by story modes' },
    mechanicHelpDensity: { description: 'Mechanic help density used by story modes' },
    cardArt: {
      toolbar: {
        icon: 'image',
        title: 'Card art',
        items: [
          { value: 'on', title: 'Show card art' },
          { value: 'off', title: 'Hide card art' },
        ],
      },
    },
  },
  decorators: [
    (Story, context) => {
      const cardArt = String(context.globals['cardArt'])
      setCardPicturesHidden(cardArt === 'off')
      const profile = selectedProfile(context)
      const story = <Story key={cardArt} />
      if (!profile?.installed) {
        return <div key={cardArt}>{story}</div>
      }
      // Pictures are addressed on render, so a flip of the switch renders the story afresh.
      return (
        <DevicePreview
          key={`${profile.name}:${cardArt}`}
          profile={profile}
          view={String(context.globals['deviceView'])}
          flipped={context.globals['deviceCutout'] === 'right'}
          zeroOffset={context.globals['deviceOffset'] === 'zero'}
        >
          {story}
        </DevicePreview>
      )
    },
  ],
  parameters: {
    options: {
      storySort: {
        order: [
          'Gameplay',
          ['Board', 'Draft', 'Actions', 'Decisions', 'Objects', 'Motion', 'Replay', 'Session'],
          'Cards',
          ['Rendering', 'Mechanic help'],
          'Shared UI',
          ['Button', 'Field', 'Modal'],
        ],
      },
    },
    backgrounds: {
      options: {
        game: { name: 'Game', value: '#1b1a19' },
      },
    },
    viewport: { options: viewportOptions },
  },
  initialGlobals: {
    backgrounds: { value: 'game' },
    viewport: { value: undefined, isRotated: false },
    cardArt: 'on',
    deviceView: 'realistic',
    deviceCutout: 'left',
  },
}

export default preview
