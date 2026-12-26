import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, waitFor } from 'storybook/test'
import type { CardView } from '@engine/state/gre-view-types'
import { Card } from './Card'
import { ComposedCardBody, cardBodyFromView } from './ComposedCardBody'
import {
  ordinaryViews,
  layoutViews,
  otherFaceViews,
  dynamicViews,
  lightningBolt,
  longMulticolorCard,
  sectionViews,
  textViews,
} from './ComposedCardBody.stories.fixtures'
import './ComposedCardBody.stories.css'

type FaceSize = 'mini' | 'thumbnail' | 'hand' | 'detail' | 'inspection'
type StoryArgs = { size: FaceSize; specimen: keyof typeof textViews }

const sizes: { size: FaceSize; label: string }[] = [
  { size: 'mini', label: 'Action rail · 52px' },
  { size: 'thumbnail', label: 'Thumbnail · 98px sample' },
  { size: 'hand', label: 'Hand · 132px sample' },
  { size: 'detail', label: 'Stack / public zone · 160px' },
  { size: 'inspection', label: 'Inspection · 220px default' },
]

const meta = {
  title: 'Cards/Rendering',
  id: 'board-composed-card-body',
  parameters: { layout: 'fullscreen', controls: { include: ['size'] } },
  args: { size: 'inspection', specimen: 'dense' },
  argTypes: {
    size: { control: 'select', options: sizes.map(({ size }) => size) },
    specimen: { control: 'select', options: Object.keys(textViews) },
  },
} satisfies Meta<StoryArgs>

export default meta
type Story = StoryObj<StoryArgs>

export const OrdinaryTypes: Story = {
  render: ({ size }, { globals }) => (
    <Gallery
      views={ordinaryViews}
      size={(globals['cardFaceSize'] as FaceSize | undefined) ?? size}
    />
  ),
  parameters: {
    docs: {
      description: {
        story:
          'Do colored, multicolor, artifact, land, and token frames share consistent proportions and typography? Use Size to inspect each production role.',
      },
    },
  },
}

export const LayoutFamilies: Story = {
  tags: ['check-render'],
  render: ({ size }, { globals }) => (
    <Gallery views={layoutViews} size={(globals['cardFaceSize'] as FaceSize | undefined) ?? size} />
  ),
  parameters: {
    modes: {
      hand: { cardFaceSize: 'hand' },
      thumbnail: { cardFaceSize: 'thumbnail' },
    },
    docs: {
      description: {
        story:
          'Do Saga, planeswalker, Battle, split, Adventure, two-faced, Room, progression, and supplemental layouts remain readable at the selected size?',
      },
    },
  },
}

export const SectionedRules: Story = {
  render: ({ size }, { globals }) => (
    <Gallery
      views={sectionViews}
      size={(globals['cardFaceSize'] as FaceSize | undefined) ?? size}
    />
  ),
  parameters: {
    docs: {
      description: {
        story:
          'On an enlarged card, are short loyalty abilities as large as ordinary rules text, and do long ones, Saga chapters and Class levels all still fit?',
      },
    },
  },
  play: async ({ canvasElement: root }) => {
    const faces = [...root.querySelectorAll<HTMLElement>('[data-layout]')]
    const size = (element: Element) => parseFloat(getComputedStyle(element).fontSize)
    await waitFor(async () => {
      for (const face of faces) {
        const name = face.ariaLabel!
        const rows = face.querySelector('ol')!
        const box = rows.parentElement!
        await expect(box.scrollHeight, name).toBeLessThanOrEqual(box.clientHeight + 1)
        // Without fitting, rows are 2.7% of the card's width. Only the fullest card goes back to that.
        if (name !== 'The Wandering Emperor') {
          await expect(size(rows.children[0]!), name).toBeGreaterThan(face.clientWidth * 0.03)
        }
        for (const [mark, text] of [...rows.children].map((row) => [...row.children])) {
          if (mark && text) {
            await expect(mark.getBoundingClientRect().right, name).toBeLessThanOrEqual(
              text.getBoundingClientRect().left,
            )
          }
        }
      }
      // A chapter's diamond does not grow with the text, so its label must not either.
      const saga = faces.find((face) => face.ariaLabel === 'Fall of the Thran')!
      const chapter = saga.querySelector('li:nth-child(2) > :first-child')!
      await expect(chapter.textContent).toBe('II, III')
      await expect(size(chapter)).toBeLessThan(saga.clientWidth * 0.025)
      // Ordinary rules text is 4.93% of the card's width.
      const row = faces[0]!.querySelector('li')!
      await expect(size(row)).toBeGreaterThan(faces[0]!.clientWidth * 0.045)
      await expect(size(row.children[0]!)).toBeCloseTo(size(row))
    })
  },
}

export const OtherFaceRules: Story = {
  render: () => (
    <StoryStage>
      {otherFaceViews.map((view) => (
        <Face key={view.instanceId} size="inspection" view={view} showFaceRules />
      ))}
    </StoryStage>
  ),
  parameters: {
    controls: { disable: true },
    docs: {
      description: {
        story:
          'Does the inspection preview show the rules of a transformed, modal, or defeated face alongside the visible face?',
      },
    },
  },
}

export const DynamicStates: Story = {
  args: { size: 'hand' },
  render: ({ size }, { globals }) => (
    <Gallery
      views={dynamicViews}
      size={(globals['cardFaceSize'] as FaceSize | undefined) ?? size}
    />
  ),
  parameters: {
    docs: {
      description: {
        story:
          'Are current loyalty, defense, unlocked doors, Class level, solved Case, level counters, modified stats, gained keywords, and hidden identity visible?',
      },
    },
  },
}

export const GameplayChrome: Story = {
  render: () => (
    <StoryStage>
      <Card card={{ ...lightningBolt, playableSpell: true }} variant="hand" />
      <Card card={longMulticolorCard} variant="preview" selected />
    </StoryStage>
  ),
  parameters: {
    controls: { disable: true },
    docs: {
      description: {
        story:
          'Does the composed face preserve playable and selected highlights in the production Card wrapper?',
      },
    },
  },
}

export const ProductionSizes: Story = {
  render: ({ specimen }) => (
    <StoryStage>
      {sizes.map(({ size, label }) => (
        <figure key={size} className="card-size-example">
          <figcaption>{label}</figcaption>
          <Face size={size} view={textViews[specimen]} />
        </figure>
      ))}
    </StoryStage>
  ),
  parameters: {
    controls: { include: ['specimen'] },
    docs: {
      description: {
        story:
          'Are the five production size roles proportionate? Compare short rules, dense rules, or a six-pip cost with Specimen. Hand and thumbnail widths here are representative samples; their containers may resize them.',
      },
    },
  },
}

export const TextFit: Story = {
  tags: ['check-render'],
  render: ({ size }, { globals }) => (
    <Gallery
      views={Object.values(textViews)}
      size={(globals['cardFaceSize'] as FaceSize | undefined) ?? size}
    />
  ),
  parameters: {
    modes: {
      hand: { cardFaceSize: 'hand' },
      thumbnail: { cardFaceSize: 'thumbnail' },
    },
    docs: {
      description: {
        story:
          'Do short rules keep their vertical inset while dense rules, long titles, and a six-pip cost fit? Size compares the same stress cases across production roles.',
      },
    },
  },
}

function Gallery({ views, size }: { views: CardView[]; size: FaceSize }) {
  return (
    <StoryStage>
      {views.map((view) => (
        <Face key={view.instanceId} size={size} view={view} />
      ))}
    </StoryStage>
  )
}

function Face({
  size,
  view,
  showFaceRules = false,
}: {
  size: FaceSize
  view: CardView
  showFaceRules?: boolean
}) {
  return (
    <div style={{ width: `var(--card-face-width-${size})`, flex: '0 0 auto' }}>
      <ComposedCardBody card={cardBodyFromView(view)} showFaceRules={showFaceRules} />
    </div>
  )
}

function StoryStage({ children }: { children: React.ReactNode }) {
  return (
    <div
      style={{
        minHeight: '100vh',
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'flex-start',
        justifyContent: 'center',
        gap: 28,
        padding: 40,
      }}
    >
      {children}
    </div>
  )
}
