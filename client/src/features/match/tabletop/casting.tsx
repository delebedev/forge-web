import { Decision, Stepper } from './decision'
import { ActionType as Action, CastingTimeOptionType as Option } from '@engine/generated/gre'
import { legalActionKey, type LegalAction } from '@engine/state/gre-view-types'
import type { CastingPromptView } from '@engine/state/gre-prompt-types'
import type { CastingControls } from '@engine/runtime/prompts/family'
import { isMana } from '@features/match/board/board-derive'
import { actionCostSuffix, actionLabelWithFace } from '@features/match/board/action-label'
import { CastingPrompt } from '@features/match/prompts/CastingPrompt'
import {
  ComposedCardBody,
  cardFrame,
  parsePlaneswalkerRulesText,
} from '@shared/cards/ComposedCardBody'
import { Cost, Payments, ManaAbilities, offerAttributes } from './mana'
import type { Card } from './cards'

export function offerOf(action: LegalAction, face?: Card['face']) {
  const { instanceId: id, actionType, cardName, label } = action
  const ability = label.startsWith(cardName + ' — ') ? label.slice(cardName.length + 3) : undefined
  const cast = label.startsWith('Cast ' + cardName)
  const title = cast
    ? label
        .slice(5 + cardName.length)
        .trim()
        .replace(/^\(([^)]+)\)/, '$1') || 'Cast'
    : ability || label
  return {
    id,
    face,
    action,
    key: legalActionKey(action),
    manaColor: action.manaColor,
    manaGroup:
      action.manaColor == null ? undefined : legalActionKey({ ...action, manaColor: undefined }),
    title,
    cost: actionCostSuffix(action),
    actionType,
    ability,
    keyword: action.alternativeKeyword,
  }
}
type Offer = ReturnType<typeof offerOf>
export type OfferMenu = { card: Card; offers: Offer[]; close: (key?: string) => void }
export type CastProps = {
  view: CastingPromptView
  controls: CastingControls | null
  base?: string
  note: (text: string) => void
}
type Face = Card['face']
type Version = {
  offer?: Offer
  option?: CastingPromptView['castingOptions'][number]
  group?: number
  label?: string
  face: Face
  title: string
  cost?: string
  /** Shown on what can't be chosen; true for a plain "Unavailable". */
  unavailable?: boolean | string
  selected?: boolean
  choose: () => void
}

// Presentation only. Use supplied mode text or linked faces first. For a
// shared printed face keep the common text and isolate known keyword clauses.
function withRules(face: Face, rulesText: string): Face {
  return rulesText.trim() ? { ...face, layout: 'ordinary', rulesText: rulesText.trim() } : face
}
function optionalFace(face: Face, paid: boolean, detail?: string): Face {
  if (face.layout !== 'ordinary') {
    return face
  }
  const lines = face.rulesText.split('\n')
  const keyword = lines.find((line) => /^(Kicker|Bargain)\b/i.test(line))
  if (!keyword) {
    return face
  }
  const common = lines.filter((line) => line !== keyword).join('\n')
  if (paid) {
    const cost = keyword.split(' (')[0]
    const line = detail && /^(Kicker|Bargain)$/i.test(cost) ? cost + ' — ' + detail : cost
    return withRules(face, line + '\n' + common)
  }
  const basic = common.replace(/(^|\. )If [^.,\n]+ was (?:kicked|bargained), [^.\n]+\./gim, '$1')
  return withRules(face, basic.replace(/\n+/g, '\n'))
}
function optionAttributes(option: NonNullable<Version['option']>, group = option.grpId) {
  return {
    'data-cto-id': option.ctoId,
    'data-option-type': option.optionType,
    'data-grp-id': group || undefined,
    'data-ability-grp-id': option.abilityGrpId || undefined,
  }
}

/** Rules text without its reminders, which an offer spells out and the card leaves to its help. */
function withoutReminders(text: string): string {
  return text
    .replace(/\s*\([^()]*\)/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/** The printed loyalty abilities an offered one can be. */
function printedAs(face: Face, ability = '') {
  const [line] = parsePlaneswalkerRulesText(withoutReminders(ability))
  return face.layout === 'planeswalker'
    ? face.abilities.filter(
        ({ label, text }) =>
          label && line?.text === withoutReminders(text) && (!line.label || line.label === label),
      )
    : []
}

/**
 * Every loyalty ability of a planeswalker with its cost, in printed order, those that can't be
 * activated now included. Null when the menu offers anything else, or an ability whose cost the
 * card does not tell.
 */
export function loyaltyVersions({ card: { face }, offers, close }: OfferMenu): Version[] | null {
  if (face.layout !== 'planeswalker') {
    return null
  }
  const left = [...offers]
  const versions = face.abilities.flatMap((printed): Version[] => {
    const { label: title, text } = printed
    if (!title) {
      return []
    }
    const at = left.findIndex(({ ability }) => printedAs(face, ability).includes(printed))
    const version = { title, face: withRules(face, text), label: `${title}: ${text}` }
    if (at >= 0) {
      const [offer] = left.splice(at, 1)
      const { cost, key } = offer
      const label = [version.label, cost].filter(Boolean).join(' · ')
      return [{ ...version, label, offer, cost, choose: () => close(key) }]
    }
    const spent = Number(/^−(\d+)$/.exec(title)?.[1])
    // The printed cost is not a threshold: other cards change it. The loyalty is a fact.
    const short = face.loyalty !== undefined && spent > Number(face.loyalty)
    const reason = short ? `Loyalty is ${face.loyalty}` : 'Unavailable'
    return [
      {
        ...version,
        label: `${version.label} ${reason}`,
        unavailable: reason,
        choose: () => {},
      },
    ]
  })
  return left.length ? null : versions
}

export function offeredVersions({ card, offers, close }: OfferMenu): Version[] {
  const ordered = [...offers].sort(
    (a, b) =>
      Number(b.actionType === Action.CastAdventure) - Number(a.actionType === Action.CastAdventure),
  )
  return ordered
    .map((offer): Version => {
      const face = offer.face ?? card.face
      const { title, cost, key, actionType: type } = offer
      const choose = () => close(key)
      if (offer.ability) {
        const ability = offer.ability
        const printed = printedAs(face, ability)
        const lines = face.layout === 'planeswalker' ? parsePlaneswalkerRulesText(ability) : []
        const explicit = lines.length === 1 && lines[0].label ? lines[0] : undefined
        const loyalty = explicit?.label ?? (printed.length === 1 ? printed[0].label : undefined)
        return {
          title: loyalty || 'Activate',
          cost,
          choose,
          face: withRules(face, explicit?.text ?? ability),
        }
      }
      const other =
        type === Action.CastAdventure || type === Action.CastOmen || type === Action.CastRight
      // Split casts use the group; CastAdventure selects its face by type.
      const faces = face.layout === 'split' ? face.faces : face.layout === 'room' ? face.doors : []
      const group = type === Action.CastAdventure ? undefined : offer.action.grpId
      const offered = group && faces.find((f) => f.grpId === group)
      const part =
        offered ||
        (face.layout === 'split' && (other || type === Action.CastLeft)
          ? face.faces[other ? 1 : 0]
          : face.layout === 'room' &&
              (type === Action.CastLeftRoom || type === Action.CastRightRoom)
            ? face.doors[type === Action.CastRightRoom ? 1 : 0]
            : face.layout === 'two-faced' && (type === Action.CastMdfc || type === Action.PlayMdfc)
              ? face.reverseFace
              : undefined)
      if (part) {
        return {
          title: part.name,
          label: [actionLabelWithFace(offer.action, part.name), cost].filter(Boolean).join(' · '),
          cost,
          choose,
          face: {
            ...face,
            ...part,
            ...cardFrame(part),
            imageUrl: part.imageUrl || face.imageUrl,
            layout: 'ordinary',
          },
        }
      }
      let version = face
      if (face.layout === 'ordinary') {
        const text = face.rulesText
        if (offers.some((o) => o.keyword === 'overload') && /^Overload\b/m.test(text)) {
          const body = text.replace(/^Overload\b.*$/m, '')
          version = withRules(
            face,
            offer.keyword === 'overload' ? body.replace(/\btarget\b/g, 'each') : body,
          )
        } else if (offers.some((o) => o.keyword === 'cleave') && /^Cleave\b/m.test(text)) {
          const body = text.replace(/^Cleave\b.*$/m, '')
          version = withRules(
            face,
            offer.keyword === 'cleave'
              ? body.replace(/ ?\[[^\]]+\]/g, '')
              : body.replace(/[[\]]/g, ''),
          )
        }
      }
      return { title, cost, choose, face: version }
    })
    .map((v, i) => ({ ...v, offer: ordered[i] }))
}

function spellVersions(face: Face, { view, controls, base, note }: CastProps): Version[] {
  const options = view.castingOptions
  const [first] = options
  if (options.length === 1 && first.modalOptions.length) {
    return first.modalOptions.map((mode, i) => {
      const named = /^([^—\n]{1,40}) — (.+)$/s.exec(mode.label)
      return {
        option: first,
        group: mode.grpId,
        label:
          mode.additionalCost && mode.additionalCost !== '{0}'
            ? mode.label + ' · Additional cost ' + mode.additionalCost
            : mode.label,
        title: mode.weight
          ? mode.weight + ' paws'
          : (named?.[1] ?? (mode.additionalCost ? '' : 'Mode ' + (i + 1))),
        face: withRules(face, named && !mode.weight ? named[2] : mode.label),
        cost: [base, mode.additionalCost === '{0}' && base ? '' : mode.additionalCost]
          .filter(Boolean)
          .join(' + '),
        unavailable: !mode.selectable && !mode.selected && !mode.selectedCount,
        selected: first.maxSelect > 1 ? !!(mode.selectedCount || mode.selected) : undefined,
        choose: () =>
          first.repeatsAllowed
            ? controls?.adjustModalOption(first, mode, 1)
            : first.maxSelect > 1
              ? controls?.toggleModalOption(first, mode)
              : void controls?.chooseModalOption(first, mode),
      }
    })
  }
  if (
    options.some((o) => o.modalOptions.length || o.manaColors.length || o.selectNOptions.length)
  ) {
    return []
  }
  // Done is an offered answer. Never invent a way to skip a payment.
  const optional =
    options.length === 2 &&
    options.some((o) => /^(Kicker|Bargain)\b/i.test(o.label)) &&
    options.some((o) => o.optionType === Option.Done)
  const ordered = [...options].sort(
    (a, b) => Number(b.optionType === Option.Done) - Number(a.optionType === Option.Done),
  )
  return ordered.map((option) => {
    const plain = option.optionType === Option.Done
    const [name, detail] = option.label.split(/\s+[–—-]\s+(.+)/)
    const mana = detail && /^(\{[^}]+\}\s*)+$/.test(detail)
    const cost = mana ? (base ? base + ' + ' + detail : '+ ' + detail) : base
    const title = plain ? 'Cast' : optional || mana ? name : option.label
    return {
      title,
      cost,
      option,
      face: optional ? optionalFace(face, !plain, detail) : face,
      choose: () => {
        if (detail && !mana) {
          note(detail)
        }
        void controls?.chooseCastingOption(option)
      },
    }
  })
}

export function CastSheet({
  source,
  menu,
  cast,
  notice,
}: {
  source: Card
  menu?: OfferMenu
  cast?: CastProps
  notice?: string
}) {
  const options = cast?.view.castingOptions
  const mana = options?.every((o) => o.manaColors.length)
  const either =
    options?.length === 1 &&
    options[0].optionType === Option.ChooseOrCost &&
    options[0].selectNOptions.length
      ? options[0]
      : null
  const actions = menu && menu.offers.every(isMana)
  const loyalty = menu && !source.zone ? loyaltyVersions(menu) : null
  const versions =
    loyalty ??
    (menu && !actions ? offeredVersions(menu) : cast ? spellVersions(source.face, cast) : [])
  const draft = versions.some((v) => v.selected !== undefined) ? options?.[0] : undefined
  const count =
    draft?.modalOptions.reduce((n, m) => n + (m.selectedCount ?? Number(m.selected)), 0) ?? 0
  const compare = versions.length > 0 || !!mana
  const complex = cast && !mana && !either && !versions.length
  const cancel = menu
    ? () => menu.close()
    : cast?.view.canCancel
      ? () => void cast.controls?.cancel()
      : undefined
  function instruction() {
    if (
      menu &&
      source.face.layout === 'planeswalker' &&
      !actions &&
      !source.zone &&
      menu.offers.some((o) => o.ability)
    ) {
      return 'Activate a loyalty ability'
    }
    if (actions) {
      return 'Choose mana'
    }
    if (mana) {
      return 'Select cost'
    }
    if (either) {
      return 'Choose an additional cost'
    }
    if (draft?.weighted) {
      return (draft.spent ?? 0) + ' of ' + draft.maxSelect + ' paws spent'
    }
    if (draft) {
      const { minSelect: min, maxSelect: max } = draft
      return 'Choose ' + (min === max ? min : min + '–' + max) + ' modes'
    }
    if (versions.length && options?.[0].modalOptions.length) {
      return 'Choose one mode'
    }
    if (complex) {
      return cast?.view.instruction || 'Choose modes'
    }
    return 'Choose one'
  }
  const heading = instruction()
  const effects =
    !loyalty &&
    versions.length > 0 &&
    versions.every((v) => v.offer?.ability || v.option?.modalOptions.length)
  return (
    <Decision
      besideBoard={effects || !!either || !!actions}
      family={cast?.view.kind}
      label={menu ? 'Choose an action for ' + source.name : undefined}
      heading={heading}
      source={source.name}
      compare={compare}
      payment={!!either}
      disabled={!!cast && (!cast.controls || !!cast.view.waiting)}
      hint={effects || !versions.length ? source.name : undefined}
      notice={notice}
      cancel={complex ? undefined : cancel}
      actions={
        <>
          {cast && draft && (
            <button
              className="cast-submit"
              disabled={count < draft.minSelect || !draft.selectionPayable}
              onClick={() => void cast.controls?.submitModalOptions(draft)}
            >
              {count >= draft.minSelect && !draft.selectionPayable
                ? 'Cannot pay together'
                : count
                  ? 'Submit modes (' + count + ')'
                  : draft.minSelect
                    ? 'Select modes'
                    : 'Continue without modes'}
            </button>
          )}
          {cast && mana && (
            <button
              className="cast-submit"
              disabled={cast.view.castingOptions.some((o) => o.selectedManaColor == null)}
              onClick={() => void cast.controls?.submitManaTypes()}
            >
              Submit mana choices
            </button>
          )}
        </>
      }
    >
      {versions.length > 0 && (
        <div className="cast-versions" data-count={versions.length}>
          {versions.map(
            (
              { title, cost, face, choose, unavailable, selected, offer, option, group, label },
              i,
            ) => (
              <div className="cast-column" key={i}>
                <button
                  type="button"
                  className="cast-version"
                  aria-label={
                    label ??
                    option?.label ??
                    [offer?.action.label, cost].filter(Boolean).join(' · ')
                  }
                  {...(offer && offerAttributes(offer))}
                  {...(option && optionAttributes(option, group))}
                  aria-pressed={selected}
                  disabled={
                    draft?.repeatsAllowed ? !draft.modalOptions[i].selectable : !!unavailable
                  }
                  onClick={choose}
                >
                  <span className="cast-label">
                    <span>
                      <Cost text={title} />
                    </span>
                    {cost && (
                      <span className="cast-mana">
                        <Cost text={cost} />
                      </span>
                    )}
                  </span>
                  {effects && face.layout === 'ordinary' && (
                    <span className="cast-effect">
                      <Cost text={face.rulesText} />
                    </span>
                  )}
                  <div className="cast-face">
                    <ComposedCardBody card={face} showFaceRules />
                  </div>
                  {unavailable && (
                    <span className="unavailable">
                      {unavailable === true ? 'Unavailable' : unavailable}
                    </span>
                  )}
                </button>
                {draft?.repeatsAllowed && (
                  <Stepper
                    label={'mode ' + (i + 1)}
                    value={draft.modalOptions[i].selectedCount ?? 0}
                    less={!!draft.modalOptions[i].selectedCount}
                    more={draft.modalOptions[i].selectable}
                    adjust={(d) =>
                      cast?.controls?.adjustModalOption(draft, draft.modalOptions[i], d)
                    }
                  />
                )}
              </div>
            ),
          )}
        </div>
      )}
      {actions && <ManaAbilities menu={menu} />}
      {cast &&
        either &&
        either.selectNOptions.map((choice) => {
          const cost = choice.label.match(/\(Additional cost: (.+)\)$/)?.[1] ?? choice.label
          return (
            <button
              className="cast-action"
              key={choice.id}
              {...optionAttributes(either)}
              data-choice-id={choice.id}
              onClick={() => {
                cast.note(cost)
                void cast.controls?.chooseCastingOptionSelect(either, choice)
              }}
            >
              <Cost text={cost} />
            </button>
          )
        })}
      {cast && mana && <Payments {...cast} />}
      {cast && complex && <CastingPrompt view={cast.view} controls={cast.controls} />}
    </Decision>
  )
}
