import type { Preview } from '@storybook/react-vite'
import { expect } from 'storybook/test'
import '../client/src/app/app.css'
import '../client/src/shared/cards/mana.css'
import './preview.css'
import { setCardPicturesHidden } from '../client/src/shared/cards/card-picture'

const productRequests: string[] = []
// The account store asks who is signed in as soon as it is imported, and the match store imports it.
const SESSION_CHECK = '/api/auth/me'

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
  tags: ['autodocs'],
  globalTypes: {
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
      // Pictures are addressed on render, so a flip of the switch renders the story afresh.
      return (
        <div key={cardArt}>
          <Story />
        </div>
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
    viewport: {
      options: {
        desktop: { name: 'Desktop', styles: { width: '1440px', height: '900px' }, type: 'desktop' },
        phonePortrait: {
          name: 'Phone portrait',
          styles: { width: '390px', height: '844px' },
          type: 'mobile',
        },
        phoneLandscape: {
          name: 'Phone landscape',
          styles: { width: '844px', height: '390px' },
          type: 'mobile',
        },
      },
    },
  },
  initialGlobals: {
    backgrounds: { value: 'game' },
    viewport: { value: undefined, isRotated: false },
    cardArt: 'on',
  },
}

export default preview
