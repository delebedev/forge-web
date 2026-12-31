import { currentFace, parsePlaneswalkerRulesText } from '@shared/cards/card-faces'
import { castFace } from './cast-face'
import type { Scene } from './projection'
import { Decision, DecisionSource, Stepper } from './decision'
import {
  ActionType as Action,
  CastingTimeOptionType as Option,
  ZoneType,
} from '@engine/generated/gre'
import {
  actionCostSuffix,
  actionLabel,
  actionTitle,
  castHeading,
} from '@engine/state/gre-action-label'
import { legalActionKey, type LegalAction } from '@engine/state/gre-view-types'
import { actionVerb } from '@engine/state/game-events'
import type { CastingPromptView } from '@engine/state/gre-prompt-types'
import type { CastingControls } from '@engine/runtime/prompts/family'
import { isMana } from '@features/match/board/board-derive'
import { CastingPrompt } from '@features/match/prompts/CastingPrompt'
import { castEffectLabel } from '@features/match/prompts/cast-effect'
import { ComposedCardBody } from '@shared/cards/ComposedCardBody'
import { cardRulesPresentation } from '@shared/cards/card-rules'
import { Cost, Payments, ManaAbilities, offerAttributes } from './mana'
import type { Card } from './cards'

export function offerOf(action: LegalAction, face?: Card['face']) {
  const { instanceId: id, actionType, abilityText } = action
  const title = actionTitle(action)
  const verb = actionVerb(actionType)
  const playsCard = verb === 'Play' || verb === 'Cast'
  // On a cast, the words belong to the ability that allows it.
  const cast = actionType === Action.Cast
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
    playsCard,
    handAbility: action.zoneType === ZoneType.Hand && !playsCard,
    ability: abilityText && !cast ? title : undefined,
    reason: abilityText && cast ? abilityText : undefined,
    keyword: action.alternativeKeyword,
  }
}
type Offer = ReturnType<typeof offerOf>
export type OfferMenu = { card: Card; offers: Offer[]; close: (key?: string) => void }
export type CastProps = {
  view: CastingPromptView
  controls: CastingControls | null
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
  effect?: string
  delta?: string
  /** What allows this cast, when no keyword names it. */
  reason?: string
  /** Shown on what can't be chosen; true for a plain "Unavailable". */
  unavailable?: boolean | string
  selected?: boolean
  choose: () => void
}

// Presentation only. Use supplied ability text or linked faces first.
function withRules(face: Face, rulesText: string): Face {
  return rulesText.trim() ? { ...face, layout: 'ordinary', rulesText: rulesText.trim() } : face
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
  return offers
    .map((offer) => castFace(card, offer))
    .sort((a, b) => a.order - b.order)
    .map(({ offer, face, part }): Version => {
      const { title, cost, key, reason, actionType: type } = offer
      const choose = () => close(key)
      const spoken = (cardName = offer.action.cardName) =>
        [actionLabel({ ...offer.action, cardName }), offer.action.grantedBy && reason, cost]
          .filter(Boolean)
          .join(' · ')
      if (offer.ability) {
        const ability = offer.ability
        const loyaltyOffer = face.layout === 'planeswalker' && !offer.handAbility
        const printed = loyaltyOffer ? printedAs(face, ability) : []
        const lines = loyaltyOffer ? parsePlaneswalkerRulesText(ability) : []
        const explicit = lines.length === 1 && lines[0].label ? lines[0] : undefined
        const loyalty = explicit?.label ?? (printed.length === 1 ? printed[0].label : undefined)
        return {
          offer,
          title: loyalty || 'Activate',
          label: spoken(),
          cost,
          choose,
          face: withRules(face, explicit?.text ?? ability),
        }
      }
      if (part) {
        return {
          offer,
          title: [part.name, castHeading(offer.action)].filter(Boolean).join(' · '),
          label: spoken(part.name),
          cost,
          reason,
          choose,
          face: part,
        }
      }
      const front =
        card.view.faceLayout === 'Modal' && (type === Action.Cast || type === Action.Play)
      return {
        offer,
        title,
        label: spoken(),
        cost,
        reason,
        choose,
        face: front ? currentFace(face) : face,
      }
    })
}

function spellVersions(source: Card, { view, controls, note }: CastProps): Version[] {
  const face = source.face
  const options = view.castingOptions
  const [first] = options
  if (options.length === 1 && first.modalOptions.length) {
    return first.modalOptions.map((mode, i) => {
      const named = /^([^—\n]{1,40}) — (.+)$/s.exec(mode.label)
      const weight = first.weighted ? mode.weight : undefined
      // A named tier can repeat its supplied surcharge in the rules line.
      const effect = mode.rulesText && (named?.[2] ?? mode.rulesText)
      const cost = mode.additionalCost
      const prefix = cost && cost + ' — '
      const rules = prefix && effect?.startsWith(prefix) ? effect.slice(prefix.length) : effect
      const name = named?.[1] === '+ ' + cost ? '' : named?.[1]
      const title = weight
        ? weight + (weight === 1 ? ' paw' : ' paws')
        : (name ?? (cost ? '' : 'Mode ' + (i + 1)))
      return {
        option: first,
        group: mode.grpId,
        label: [
          weight ? title : '',
          mode.label,
          cost && cost !== '{0}' && !mode.label.includes(cost) ? 'Additional cost ' + cost : '',
        ]
          .filter(Boolean)
          .join(' · '),
        title,
        face: rules ? withRules(face, rules) : face,
        effect: rules,
        cost: cost && cost !== '{0}' ? '+ ' + cost : undefined,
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
  return options.map((option) => {
    const plain = option.optionType === Option.Done
    const [name, detail] = option.label.split(/\s+[–—-]\s+(.+)/)
    const mana = detail && /^(\{[^}]+\}\s*)+$/.test(detail)
    const effect = castEffectLabel(option.effect, source.view.faceDown ? undefined : source.id)
    const cost = plain ? (effect ? 'No added cost' : undefined) : mana ? '+ ' + detail : detail
    const title = plain ? 'Cast' : (name ?? option.label)
    return {
      title,
      cost,
      option,
      delta: effect,
      face,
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
  inspect,
  entry,
  menu,
  cast,
  notice,
}: {
  source: Card
  inspect?: (c: Card) => void
  entry?: Scene['stack'][number]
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
  const loyaltyMenu = menu && !source.zone && !menu.offers.some((offer) => offer.handAbility)
  const loyalty = loyaltyMenu ? loyaltyVersions(menu) : null
  const versions =
    loyalty ?? (menu && !actions ? offeredVersions(menu) : cast ? spellVersions(source, cast) : [])
  const draft = versions.some((v) => v.selected !== undefined) ? options?.[0] : undefined
  const mode = options?.length === 1 && options[0].modalOptions.length ? options[0] : undefined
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
      loyaltyMenu &&
      source.face.layout === 'planeswalker' &&
      !actions &&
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
    if (versions.length && mode) {
      return mode.minSelect ? 'Choose one mode' : 'Choose up to one mode'
    }
    if (complex) {
      return cast?.view.instruction || 'Choose modes'
    }
    return 'Choose one'
  }
  const heading = instruction()
  const paymentRules = either ? cardRulesPresentation(source.view).rulesText : ''
  const effects =
    !loyalty &&
    versions.length > 0 &&
    versions.every((v) => v.offer?.ability || v.option?.modalOptions.length)
  return (
    <Decision
      besideBoard={(effects && !mode) || !!either || !!actions}
      family={cast?.view.kind}
      label={menu ? 'Choose an action for ' + source.name : undefined}
      heading={heading}
      source={source.name}
      reference={
        mode &&
        inspect && (
          <DecisionSource origin={entry?.source ?? source} entry={entry} inspect={inspect} />
        )
      }
      compare={compare}
      payment={!!either}
      disabled={!!cast && (!cast.controls || !!cast.view.waiting)}
      hint={
        paymentRules ? (
          <>
            {source.name}
            <span className="cast-payment-rules" data-card-rules="">
              <Cost text={paymentRules} />
            </span>
          </>
        ) : effects || !versions.length ? (
          source.name
        ) : undefined
      }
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
                  ? 'Confirm modes'
                  : draft.minSelect
                    ? 'Select modes'
                    : 'Continue without modes'}
            </button>
          )}
          {cast && !draft && !complex && mode?.minSelect === 0 && (
            <button
              className="cast-submit"
              onClick={() => void cast.controls?.submitModalOptions(mode)}
            >
              Choose no mode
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
        <div
          className="cast-versions"
          data-modes={mode ? true : undefined}
          data-count={versions.length}
        >
          {versions.map(
            (
              {
                title,
                cost,
                effect,
                delta,
                reason,
                face,
                choose,
                unavailable,
                selected,
                offer,
                option,
                group,
                label,
              },
              i,
            ) => (
              <div className="cast-column" key={i}>
                <button
                  type="button"
                  className="cast-version"
                  aria-label={
                    label ??
                    (option ? [option.label, delta].filter(Boolean).join(' · ') : undefined)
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
                      {mode?.weighted && mode.modalOptions[i]?.weight ? (
                        <span aria-label={title} className="cast-paws">
                          {Array.from({ length: mode.modalOptions[i].weight }, (_, index) => (
                            <i key={index} className="ms ms-paw" aria-hidden="true" />
                          ))}
                        </span>
                      ) : (
                        <Cost text={title} />
                      )}
                    </span>
                    {cost && (
                      <span className="cast-mana">
                        <Cost text={cost} />
                      </span>
                    )}
                  </span>
                  {delta && (
                    <span className="cast-delta" data-cast-effect="">
                      {delta}
                    </span>
                  )}
                  {reason && (
                    <span className="cast-delta" data-cast-reason="">
                      <Cost text={reason} />
                    </span>
                  )}
                  {(effect || (effects && offer?.ability && face.layout === 'ordinary')) && (
                    <span className="cast-effect">
                      <Cost text={effect ?? (face.layout === 'ordinary' ? face.rulesText : '')} />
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
