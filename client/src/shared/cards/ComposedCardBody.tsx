import { useLayoutEffect, useRef, type ReactNode } from 'react'
import type { CardFaceView, CardView, ChosenValue } from '@engine/state/gre-view-types'
import { creatureValues } from './creature-values'
import { CardTitle } from './CardTitle'
import { parseManaSymbols } from './mana'
import { cx } from '@shared/react/cx'
import { artCropUrl } from './scryfall'
import type { CardArtwork } from './card-artwork'
import { cardColors } from './card-colors'
import { cardTypesLabel } from './card-types'
import 'keyrune/css/keyrune.css'
import './card-typography.css'
import './card-sizes.css'
import styles from './ComposedCardBody.module.css'
import { fitCardText } from './card-text-fit'
import { cardRulesPresentation, normalizeRulesText } from './card-rules'

type CardAffinity = 'white' | 'blue' | 'black' | 'red' | 'green' | 'multicolor' | 'colorless'
type CardMaterial = 'ordinary' | 'artifact' | 'land'
type RulesSection = { label: string; text: string; cost?: string; dimmed?: boolean }

interface CardBodyBase {
  printedTypeLine?: string
  abilitiesRemoved?: boolean
  blockedLines?: Set<number>
  keywords?: string[]
  grantedKeywords?: string[]
  modifiedCost?: boolean
  modifiedStats?: CardView['modifiedStats']
  name: string
  manaCost: string
  typeLine: string
  artwork?: CardArtwork
  setCode?: string
  rarity?: string
  frame: CardAffinity
  material: CardMaterial
  stateLabels: string[]
  /** What the permanent remembers choosing, shown above its rules text. */
  chosenValues?: ChosenValue[]
}

export interface OrdinaryCardBody extends CardBodyBase {
  layout: 'ordinary'
  rulesText: string
  powerToughness?: string
}

export interface SagaCardBody extends CardBodyBase {
  layout: 'saga'
  reminderText: string
  chapters: RulesSection[]
}

export interface PlaneswalkerCardBody extends CardBodyBase {
  layout: 'planeswalker'
  abilities: RulesSection[]
  loyalty?: string
}

export interface BattleCardBody extends CardBodyBase {
  layout: 'battle'
  rulesText: string
  defense?: string
  reverseFace?: CardFaceView
  /** The other face's displayed rules; empty when the other face is ambiguous. */
  reverseFaceRules?: string
}

export interface SplitCardBody extends CardBodyBase {
  layout: 'split'
  mode: string
  faces: CardFaceView[]
}

export interface TwoFacedCardBody extends CardBodyBase {
  layout: 'two-faced'
  rulesText: string
  powerToughness?: string
  reverseFace?: CardFaceView
  /** The other face's displayed rules; empty when the other face is ambiguous. */
  reverseFaceRules?: string
}

export interface RoomCardBody extends CardBodyBase {
  layout: 'room'
  doors: Array<CardFaceView & { unlocked: boolean }>
}

export interface ProgressionCardBody extends CardBodyBase {
  layout: 'progression'
  introText: string
  sections: RulesSection[]
  activeLabel?: string
  powerToughness?: string
}

export interface SupplementalCardBody extends CardBodyBase {
  layout: 'supplemental'
  rulesText: string
}

export interface FaceDownCardBody extends CardBodyBase {
  layout: 'face-down'
}

export type ComposedCardBodyModel =
  | OrdinaryCardBody
  | SagaCardBody
  | PlaneswalkerCardBody
  | BattleCardBody
  | SplitCardBody
  | TwoFacedCardBody
  | RoomCardBody
  | ProgressionCardBody
  | SupplementalCardBody
  | FaceDownCardBody

export type CardReadingSize = 'miniature' | 'readable'
type StackContent = { effect: string; ability: boolean; details: ReactNode }

export function ComposedCardBody({
  card,
  decorativeArt = false,
  showFaceRules = false,
  stack,
  readingSize = stack ? 'readable' : 'miniature',
}: {
  readingSize?: CardReadingSize
  card: ComposedCardBodyModel
  decorativeArt?: boolean
  /** Shows the other face's rules text; meant for inspection-sized cards. */
  showFaceRules?: boolean
  /** Display just the spell or ability currently resolving inside the printed frame. */
  stack?: StackContent
}) {
  const artist = card.artwork?.artist
  const cost = stack?.ability ? '' : card.manaCost
  const faceDown = card.layout === 'face-down'

  return (
    <div
      className={cx(
        styles.card,
        styles[card.frame],
        card.material !== 'ordinary' && styles[card.material],
        faceDown && styles.back,
      )}
      data-layout={card.layout}
      data-reading-size={readingSize}
      data-stack-face={stack && (stack.ability ? 'ability' : 'spell')}
      aria-label={card.name}
    >
      <div className={styles.innerFrame}>
        <CardTitle name={card.name} cost={cost} modified={card.modifiedCost} />

        {stack ? (
          <StackBody card={card} stack={stack} />
        ) : (
          <CardBody card={card} decorativeArt={decorativeArt} showFaceRules={showFaceRules} />
        )}

        {!stack && card.stateLabels.length > 0 && (
          <div className={styles.stateRail} aria-label="Current card state">
            {card.stateLabels.map((label) => (
              <span key={label}>{label}</span>
            ))}
          </div>
        )}
        <div className={styles.footer}>{artist && <span>Illus. {artist}</span>}</div>
      </div>
    </div>
  )
}

function StackBody({ card, stack }: { card: ComposedCardBodyModel; stack: StackContent }) {
  return (
    <>
      <CardArt card={card} decorative />
      <TypeLine card={stack.ability ? { ...card, typeLine: 'Ability' } : card} />
      <div className={styles.stackText}>
        <div>{renderRulesText(stack.effect)}</div>
        {stack.details}
      </div>
    </>
  )
}

function CardBody({
  card,
  decorativeArt,
  showFaceRules,
}: {
  card: ComposedCardBodyModel
  decorativeArt: boolean
  showFaceRules: boolean
}) {
  switch (card.layout) {
    case 'ordinary':
      return <OrdinaryBody card={card} decorativeArt={decorativeArt} />
    case 'saga':
      return <SagaBody card={card} decorativeArt={decorativeArt} />
    case 'planeswalker':
      return <PlaneswalkerBody card={card} decorativeArt={decorativeArt} />
    case 'battle':
      return <BattleBody card={card} decorativeArt={decorativeArt} showFaceRules={showFaceRules} />
    case 'split':
      return <SplitBody card={card} decorativeArt={decorativeArt} />
    case 'two-faced':
      return (
        <TwoFacedBody card={card} decorativeArt={decorativeArt} showFaceRules={showFaceRules} />
      )
    case 'room':
      return <RoomBody card={card} decorativeArt={decorativeArt} />
    case 'progression':
      return <ProgressionBody card={card} decorativeArt={decorativeArt} />
    case 'supplemental':
      return <SupplementalBody card={card} decorativeArt={decorativeArt} />
    case 'face-down':
      return <div className={styles.cardBackMark} aria-hidden="true" />
  }
}

function OrdinaryBody({ card, decorativeArt }: BodyProps<OrdinaryCardBody>) {
  return (
    <>
      <CardArt card={card} decorative={decorativeArt} />
      <TypeLine card={card} />
      <RulesBox
        text={card.rulesText}
        chosen={card.chosenValues}
        granted={card.grantedKeywords?.join()}
      >
        <LiveRules card={card} />
      </RulesBox>
      {card.powerToughness && (
        <CreatureBadge pair={card.powerToughness} modified={card.modifiedStats} />
      )}
    </>
  )
}

function SagaBody({ card, decorativeArt }: BodyProps<SagaCardBody>) {
  return (
    <>
      <div className={styles.sagaBody}>
        <SectionBox className={styles.chapterRail} sections={card.chapters}>
          <p className={styles.reminder}>{card.reminderText}</p>
          <SectionList sections={card.chapters} marks="chapter" />
        </SectionBox>
        <CardArt card={card} decorative={decorativeArt} />
      </div>
      <TypeLine card={card} />
    </>
  )
}

function PlaneswalkerBody({ card, decorativeArt }: BodyProps<PlaneswalkerCardBody>) {
  return (
    <>
      <CardArt card={card} compact decorative={decorativeArt} />
      <TypeLine card={card} />
      <SectionBox className={styles.abilityBox} sections={card.abilities}>
        <SectionList sections={card.abilities} marks="loyalty" />
      </SectionBox>
      {card.loyalty && <ValueBadge label="Loyalty">{card.loyalty}</ValueBadge>}
    </>
  )
}

function BattleBody({
  card,
  decorativeArt,
  showFaceRules,
}: BodyProps<BattleCardBody> & { showFaceRules: boolean }) {
  const faceRules = showFaceRules ? (card.reverseFaceRules ?? '') : ''
  return (
    <>
      <CardArt card={card} compact={Boolean(faceRules)} decorative={decorativeArt} />
      <TypeLine card={card} />
      <RulesBox
        text={`${card.rulesText}\n${faceRules}`}
        expanded={Boolean(faceRules)}
        chosen={card.chosenValues}
        granted={card.grantedKeywords?.join()}
      >
        <LiveRules card={card} />
        {card.reverseFace && (
          <FaceCue face={card.reverseFace} label="Defeated face" rulesText={faceRules} />
        )}
      </RulesBox>
      {card.defense && <ValueBadge label="Defense">{card.defense}</ValueBadge>}
    </>
  )
}

function SplitBody({ card, decorativeArt }: BodyProps<SplitCardBody>) {
  const [main, adventure] = card.faces
  if (card.mode === 'Adventure' && main && adventure) {
    return (
      <>
        <CardArt card={card} decorative={decorativeArt} compact />
        <TypeLine card={card} />
        <div className={styles.adventurePages}>
          <section>
            <CardTitle name={adventure.name} cost={adventure.manaCost} />
            <small>{adventure.typeLine}</small>
            <RulesBox text={adventure.rulesText}>{renderRulesText(adventure.rulesText)}</RulesBox>
          </section>
          <RulesBox text={main.rulesText}>
            <LiveRules card={{ ...card, rulesText: main.rulesText }} />
          </RulesBox>
        </div>
        {main.powerToughness && (
          <CreatureBadge pair={main.powerToughness} modified={card.modifiedStats} />
        )}
      </>
    )
  }
  return (
    <>
      <div className={styles.splitBody} data-split-mode={card.mode.toLowerCase()}>
        {card.faces.map((face) => (
          <FacePanel key={face.grpId} face={face} decorative={decorativeArt} />
        ))}
      </div>
      <TypeLine card={card} />
    </>
  )
}

function TwoFacedBody({
  card,
  decorativeArt,
  showFaceRules,
}: BodyProps<TwoFacedCardBody> & { showFaceRules: boolean }) {
  const faceRules = showFaceRules ? (card.reverseFaceRules ?? '') : ''
  return (
    <>
      <CardArt card={card} compact={Boolean(faceRules)} decorative={decorativeArt} />
      <TypeLine card={card} />
      <RulesBox
        text={`${card.rulesText}\n${faceRules}`}
        expanded={Boolean(faceRules)}
        chosen={card.chosenValues}
        granted={card.grantedKeywords?.join()}
      >
        <LiveRules card={card} />
        {card.reverseFace && (
          <FaceCue face={card.reverseFace} label="Other face" rulesText={faceRules} />
        )}
      </RulesBox>
      {card.powerToughness && (
        <CreatureBadge pair={card.powerToughness} modified={card.modifiedStats} />
      )}
    </>
  )
}

function RoomBody({ card, decorativeArt }: BodyProps<RoomCardBody>) {
  return (
    <>
      <div className={styles.roomBody}>
        {card.doors.map((door) => (
          <FacePanel
            key={door.grpId}
            face={door}
            state={door.unlocked ? 'Unlocked' : 'Locked'}
            decorative={decorativeArt}
          />
        ))}
      </div>
      <TypeLine card={card} />
    </>
  )
}

function ProgressionBody({ card, decorativeArt }: BodyProps<ProgressionCardBody>) {
  return (
    <>
      <CardArt card={card} compact decorative={decorativeArt} />
      <TypeLine card={card} />
      <SectionBox className={styles.progressionBox} sections={card.sections}>
        {card.introText && (
          <p className={styles.progressionIntro}>{renderRulesText(card.introText)}</p>
        )}
        <SectionList sections={card.sections} activeLabel={card.activeLabel} />
      </SectionBox>
      {card.powerToughness && (
        <CreatureBadge pair={card.powerToughness} modified={card.modifiedStats} />
      )}
    </>
  )
}

function SupplementalBody({ card, decorativeArt }: BodyProps<SupplementalCardBody>) {
  return (
    <>
      <CardArt card={card} compact decorative={decorativeArt} />
      <TypeLine card={card} />
      <RulesBox
        text={card.rulesText}
        chosen={card.chosenValues}
        granted={card.grantedKeywords?.join()}
      >
        <LiveRules card={card} />
      </RulesBox>
    </>
  )
}

type BodyProps<T extends CardBodyBase> = { card: T; decorativeArt: boolean }

function CardArt({
  card,
  compact = false,
  decorative,
}: {
  card: CardBodyBase
  compact?: boolean
  decorative: boolean
}) {
  return (
    <div className={cx(styles.artBox, compact && styles.compactArt)}>
      <span className={styles.noArt}>{cardTypesLabel(card.typeLine, 'CARD')}</span>
      {card.artwork && (
        <img
          src={artCropUrl(card.artwork.imageUrl)}
          alt={decorative ? '' : card.name}
          decoding="async"
          onError={(event) => {
            event.currentTarget.hidden = true
          }}
        />
      )}
    </div>
  )
}

function FacePanel({
  face,
  state,
  decorative,
}: {
  face: CardFaceView
  state?: string
  decorative: boolean
}) {
  const mana = parseManaSymbols(face.manaCost)
  return (
    <section className={styles.facePanel}>
      <header>
        <strong>{face.name}</strong>
        <span className={styles.faceMana} aria-label={face.manaCost}>
          {mana.map((symbol, index) => (
            <i key={`${symbol.label}-${index}`} className={symbol.classes} aria-hidden="true" />
          ))}
        </span>
      </header>
      <div className={styles.faceArt}>
        {face.artwork && (
          <img src={artCropUrl(face.artwork.imageUrl)} alt={decorative ? '' : face.name} />
        )}
      </div>
      <small>{face.typeLine}</small>
      <p>{renderRulesText(face.rulesText)}</p>
      {state && <b data-state={state.toLowerCase()}>{state}</b>}
      {(face.powerToughness || face.loyalty || face.defense) && (
        <em>{face.powerToughness || face.loyalty || face.defense}</em>
      )}
    </section>
  )
}

function FaceCue({
  face,
  label,
  rulesText,
}: {
  face: CardFaceView
  label: string
  rulesText: string
}) {
  if (!rulesText) {
    return (
      <aside className={styles.faceCue}>
        <span>{label}</span>
        <strong>{face.name}</strong>
        <small>{face.typeLine}</small>
      </aside>
    )
  }
  const value = face.powerToughness || face.loyalty || face.defense
  return (
    <div className={styles.faceCue} role="group" aria-label={`${label}: ${face.name}`}>
      <span>{label}</span>
      <strong>{face.name}</strong>
      <small>{[face.typeLine, value].filter(Boolean).join(' · ')}</small>
      <span className={styles.faceCueRules}>{renderRulesText(rulesText)}</span>
    </div>
  )
}

const RARITY_CLASSES: Record<string, string> = {
  basicland: 'common',
  common: 'common',
  uncommon: 'uncommon',
  rare: 'rare',
  mythic: 'mythic',
  mythicrare: 'mythic',
  special: 'timeshifted',
}

function TypeLine({ card }: { card: CardBodyBase }) {
  const code = card.setCode?.trim().toLowerCase()
  const printed = new Set(card.printedTypeLine?.toLowerCase().split(/\s+/))
  const rarityKey = card.rarity?.toLowerCase().replaceAll(' ', '') ?? ''
  const rarity = RARITY_CLASSES[rarityKey]
  const rarityLabel =
    rarityKey === 'basicland' ? 'basic land' : rarity === 'mythic' ? 'mythic rare' : rarityKey
  return (
    <div className={styles.typeLine}>
      <span>
        {card.printedTypeLine && card.printedTypeLine !== card.typeLine
          ? card.typeLine.split(/(\s+)/).map((word, index) =>
              /\p{L}/u.test(word) && !printed.has(word.toLowerCase()) ? (
                <span key={index} className={styles.addedType}>
                  {word}
                </span>
              ) : (
                word
              ),
            )
          : card.typeLine}
      </span>
      {code && /^[a-z0-9]{2,8}$/.test(code) && (
        <i
          className={cx(
            styles.setSymbol,
            'ss',
            `ss-${code}`,
            `ss-${rarity ?? 'common'}`,
            rarity && rarity !== 'common' && 'ss-grad',
          )}
          role="img"
          aria-label={`Set ${code.toUpperCase()}${rarity ? `, ${rarityLabel}` : ''}`}
        />
      )}
    </div>
  )
}

/** The action identifies the ability. Only dim a line if its printed effect matches uniquely. */
function blockedRules(card: CardView, rules: string) {
  if (!card.activationRestrictions?.length) {
    return
  }
  const effects = rules.split('\n').map((line) => {
    const colon = line.indexOf(':')
    return colon < 0 ? '' : line.slice(colon + 1).trim()
  })
  const blocked = new Set<number>()
  for (const { effect } of card.activationRestrictions) {
    if (!effect) {
      continue
    }
    const text = normalizeRulesText(effect)
    const line = effects.indexOf(text)
    if (line >= 0 && line === effects.lastIndexOf(text)) {
      blocked.add(line)
    }
  }
  return blocked
}

function LiveRules({ card }: { card: CardBodyBase & { rulesText: string } }) {
  return (
    <>
      {card.grantedKeywords?.length ? (
        <span className={styles.granted}>{card.grantedKeywords.join(', ')}</span>
      ) : null}
      {card.rulesText.split('\n').map((line, index) => (
        <span
          key={index}
          data-keywords={
            card.keywords?.length &&
            line
              .split(', ')
              .every((word) =>
                card.keywords?.some((keyword) => keyword.toLowerCase() === word.toLowerCase()),
              )
              ? ''
              : undefined
          }
          className={
            card.abilitiesRemoved || card.blockedLines?.has(index) ? styles.removed : undefined
          }
        >
          {index > 0 && '\n'}
          {renderRulesText(line)}
        </span>
      ))}
    </>
  )
}

function RulesBox({
  children,
  text,
  expanded = false,
  chosen,
  granted,
}: {
  granted?: string
  children: ReactNode
  text: string
  expanded?: boolean
  chosen?: ChosenValue[]
}) {
  const ref = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    return ref.current ? fitCardText(ref.current, 'rules') : undefined
  }, [text, granted])

  return (
    <div
      ref={ref}
      data-card-rules=""
      className={cx(styles.rulesBox, expanded && styles.expandedRules)}
    >
      {chosen?.length ? (
        <div className={styles.chosenValues}>
          {chosen.map(({ kind, label }) => (
            <span key={`${kind}-${label}`} aria-label={`Chosen ${kind}: ${label}`}>
              {label}
            </span>
          ))}
        </div>
      ) : null}
      <div className={styles.rulesText}>{children}</div>
    </div>
  )
}

/** Rules in rows. The text is as large as ordinary rules text unless the rows need the room. */
function SectionBox({
  children,
  className,
  sections,
}: {
  children: ReactNode
  className?: string
  sections: RulesSection[]
}) {
  const ref = useRef<HTMLDivElement>(null)
  const text = sections.map((section) => section.text).join('\n')

  useLayoutEffect(() => {
    return ref.current ? fitCardText(ref.current, 'sections') : undefined
  }, [text])

  return (
    <div ref={ref} data-card-rules="" className={cx(styles.sectionBox, className)}>
      {children}
    </div>
  )
}

function CreatureBadge({ pair, modified }: { pair: string; modified?: CardView['modifiedStats'] }) {
  const values = modified && creatureValues(pair, modified)
  if (!values) {
    return <ValueBadge>{pair}</ValueBadge>
  }
  return (
    <ValueBadge label={values.label}>
      <span data-modified={values.powerChanged || undefined}>{values.power}</span>/
      <span data-modified={values.toughnessChanged || undefined}>{values.toughness}</span>
    </ValueBadge>
  )
}

function ValueBadge({ children, label }: { children: ReactNode; label?: string }) {
  return (
    <strong className={styles.valueBadge} aria-label={label}>
      {children}
    </strong>
  )
}

function SectionList({
  sections,
  marks,
  activeLabel,
}: {
  sections: RulesSection[]
  marks?: 'chapter' | 'loyalty'
  activeLabel?: string
}) {
  return (
    <ol className={styles.sectionList}>
      {sections.map((section) => (
        <li
          key={`${section.label}-${section.text}`}
          className={section.dimmed ? styles.removed : undefined}
          data-active={section.label === activeLabel || undefined}
        >
          {section.label && (
            <span
              className={cx(
                styles.sectionMark,
                marks === 'chapter' && styles.chapterMark,
                marks === 'loyalty' && styles.loyaltyMark,
              )}
            >
              {section.label}
            </span>
          )}
          <span>
            {section.cost && <b>{renderRulesText(section.cost)}</b>}
            {renderRulesText(section.text)}
          </span>
        </li>
      ))}
    </ol>
  )
}

export function cardBodyFromView(
  card: CardView,
  rules?: ReturnType<typeof cardRulesPresentation>,
): ComposedCardBodyModel {
  if (card.faceDown) {
    return {
      layout: 'face-down',
      name: 'Face-down card',
      manaCost: '',
      typeLine: '',
      frame: 'colorless',
      material: 'ordinary',
      stateLabels: [],
    }
  }

  const { rulesText, faces, mechanicHelp } = rules ?? cardRulesPresentation(card)
  const base: CardBodyBase = {
    name: card.name,
    manaCost: card.manaCost,
    typeLine: card.typeLine,
    artwork: card.artwork,
    setCode: card.setCode,
    rarity: card.rarity,
    ...cardFrame(card),
    stateLabels: cardStateLabels(card),
    printedTypeLine: card.printedTypeLine,
    abilitiesRemoved: card.abilityLoss !== undefined,
    blockedLines: blockedRules(card, rulesText),
    keywords: card.keywords,
    grantedKeywords: card.grantedKeywords,
    modifiedStats: card.modifiedStats,
    chosenValues: card.chosenValues,
  }
  const saga = /(?:^|\s|—)Saga(?:$|\s)/i.test(card.typeLine) ? parseSagaRulesText(rulesText) : null
  const progression = isProgressionCard(card) ? parseProgressionRulesText(rulesText) : null
  const otherFaces = faces.filter((face) => face.name !== card.name)
  const reverseFace = otherFaces[0]
  // Meld and Specialize link several faces; the first is not necessarily the other side.
  const reverseFaceRules = otherFaces.length === 1 ? otherFaces[0]!.rulesText : ''

  if (/\bRoom\b/i.test(card.typeLine) && faces.length) {
    return {
      ...base,
      layout: 'room',
      doors: faces.map((face, index) => ({
        ...face,
        unlocked: card.roomDoors?.[index]?.unlocked === true,
      })),
    }
  }
  if (saga?.chapters.length) {
    return { ...base, layout: 'saga', ...saga }
  }
  if (/\bPlaneswalker\b/i.test(card.typeLine)) {
    return {
      ...base,
      layout: 'planeswalker',
      abilities: normalizeRulesText(rulesText)
        .split('\n')
        .flatMap((line, index) =>
          parsePlaneswalkerRulesText(line).map((ability) => ({
            ...ability,
            dimmed: base.abilitiesRemoved || base.blockedLines?.has(index),
          })),
        ),
      loyalty: currentValue(card, 'loyalty') ?? card.loyalty,
    }
  }
  if (/\bBattle\b/i.test(card.typeLine)) {
    return {
      ...base,
      layout: 'battle',
      rulesText,
      defense: currentValue(card, 'defense') ?? card.defense,
      reverseFace,
      reverseFaceRules,
    }
  }
  if (/^Split$/i.test(card.faceLayout ?? '') && faces.length) {
    return { ...base, layout: 'split', mode: card.faceLayout!, faces }
  }
  if (/^(Adventure|Omen)$/i.test(card.faceLayout ?? '') && faces.length) {
    return {
      ...base,
      layout: 'split',
      mode: card.faceLayout!,
      faces: [
        { ...cardFaceFromView(card, rulesText), mechanicHelp },
        ...faces.filter((face) => face.grpId !== card.grpId),
      ],
    }
  }
  if (/^(Transform|Meld|Modal|Flip|Prepare|Specialize)$/i.test(card.faceLayout ?? '')) {
    return {
      ...base,
      layout: 'two-faced',
      rulesText,
      powerToughness: card.powerToughness || undefined,
      reverseFace,
      reverseFaceRules,
    }
  }
  if (progression?.sections.length) {
    return {
      ...base,
      layout: 'progression',
      ...progression,
      activeLabel: progressionLabel(card),
      powerToughness: card.powerToughness || undefined,
    }
  }
  if (/\b(Dungeon|Plane|Phenomenon|Scheme|Vanguard|Conspiracy|Emblem)\b/i.test(card.typeLine)) {
    return { ...base, layout: 'supplemental', rulesText }
  }
  return {
    ...base,
    layout: 'ordinary',
    rulesText,
    powerToughness: card.powerToughness || undefined,
  }
}

function cardFaceFromView(card: CardView, rulesText: string): CardFaceView {
  return {
    grpId: card.grpId,
    name: card.name,
    typeLine: card.typeLine,
    manaCost: card.manaCost,
    colors: card.colors,
    powerToughness: card.powerToughness,
    rulesText,
    artwork: card.artwork,
    loyalty: card.loyalty,
    defense: card.defense,
  }
}

export function parseSagaRulesText(
  rulesText: string,
): Pick<SagaCardBody, 'reminderText' | 'chapters'> {
  const chapters: SagaCardBody['chapters'] = []
  const reminder: string[] = []
  const chapterLine = /^((?:I|II|III|IV|V)(?:\s*,\s*(?:I|II|III|IV|V))*)\s+[—-]\s+(.+)$/

  for (const line of normalizeRulesText(rulesText).split('\n')) {
    const match = line.trim().match(chapterLine)
    if (match) {
      chapters.push({ label: match[1]!, text: match[2]! })
    } else if (line.trim()) {
      reminder.push(line.trim())
    }
  }
  return { reminderText: reminder.join(' '), chapters }
}

export function parsePlaneswalkerRulesText(rulesText: string): RulesSection[] {
  return normalizeRulesText(rulesText)
    .split('\n')
    .flatMap((raw) => {
      const line = raw.trim()
      const match = line.match(/^\[?([+−-]?(?:\d+|X))\]?:\s*(.+)$/)
      // A static or triggered line has no loyalty cost, and keeps its place among the others.
      return match
        ? [{ label: match[1]!.replace('-', '−'), text: match[2]! }]
        : line
          ? [{ label: '', text: line }]
          : []
    })
}

export function parseProgressionRulesText(
  rulesText: string,
): Pick<ProgressionCardBody, 'introText' | 'sections'> {
  const intro: string[] = []
  const sections: RulesSection[] = []
  let current: RulesSection | undefined

  for (const raw of normalizeRulesText(rulesText).split('\n')) {
    const line = raw.trim()
    const caseMarker = line.match(/^(To solve|Solved)\s+[—-]\s*(.*)$/i)
    const classMarker = line.match(/^(.*?):\s*Level\s+(\d+)$/i)
    const levelMarker = line.match(/^LEVEL\s+(?!up\b)(.+)$/i)
    if (caseMarker) {
      current = { label: titleCase(caseMarker[1]!), text: caseMarker[2]! }
      sections.push(current)
    } else if (classMarker) {
      current = { label: `Level ${classMarker[2]}`, cost: classMarker[1]!, text: '' }
      sections.push(current)
    } else if (levelMarker) {
      current = { label: `Level ${levelMarker[1]}`, text: '' }
      sections.push(current)
    } else if (line) {
      if (current) {
        current.text = [current.text, line].filter(Boolean).join('\n')
      } else {
        intro.push(line)
      }
    }
  }
  return { introText: intro.join('\n'), sections }
}

const AFFINITIES = { W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green' } as const

/** The frame of a card, or of one of its faces drawn as a card of its own. */
export function cardFrame(card: CardView | CardFaceView): Pick<CardBodyBase, 'frame' | 'material'> {
  return { frame: cardAffinity(card), material: cardMaterial(card.typeLine) }
}

function cardAffinity(card: CardView | CardFaceView): CardAffinity {
  const [color, ...others] = cardColors(card)
  if (others.length > 0) {
    return 'multicolor'
  }
  return color ? AFFINITIES[color] : 'colorless'
}

function cardMaterial(typeLine: string): CardMaterial {
  if (/\bland\b/i.test(typeLine)) {
    return 'land'
  }
  if (/\bartifact\b/i.test(typeLine)) {
    return 'artifact'
  }
  return 'ordinary'
}

function cardStateLabels(card: CardView): string[] {
  return [
    card.phasedOut ? 'Phased out' : '',
    card.damage ? `${card.damage} damage marked` : '',
    card.solved ? 'Solved' : '',
    card.ringBearer ? 'Ring-bearer' : '',
    card.classLevel ? `Level ${card.classLevel}` : '',
  ].filter(Boolean)
}

function currentValue(card: CardView, name: string): string | undefined {
  const counter = card.counters?.find((candidate) => candidate.name.toLowerCase() === name)
  return counter?.count ? String(counter.count) : undefined
}

function progressionLabel(card: CardView): string | undefined {
  if (card.solved) {
    return 'Solved'
  }
  if (card.classLevel) {
    return `Level ${card.classLevel}`
  }
  const level = card.counters?.find((counter) => /level/i.test(counter.name))?.count
  return level ? `Level ${level}` : undefined
}

function isProgressionCard(card: CardView): boolean {
  return /\b(Class|Case)\b/i.test(card.typeLine) || /(?:^|\n)LEVEL\s+\d/i.test(card.rulesText ?? '')
}

export function renderRulesText(text: string): ReactNode[] {
  return text.split(/(\{[^}]+\})/g).map((part, index) => {
    const symbol = parseManaSymbols(part)[0]
    return symbol ? (
      <i key={index} className={cx(symbol.classes, styles.inlineMana)} aria-label={symbol.label} />
    ) : (
      part
    )
  })
}

function titleCase(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1).toLowerCase()
}
