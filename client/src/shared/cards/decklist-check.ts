/**
 * Owns a pasted decklist's check and its recovery until the caller commits the checked
 * deck. The import dialog is the view over one of these.
 */

import { useEffect, useState, useSyncExternalStore } from 'react'
import {
  trackDeckImportException,
  trackDeckImportRejected,
  trackDeckImportUnresolved,
  trackDeckPaste,
  type DeckListSource,
} from '@shared/observability/analytics-deck-import'
import { type ParseDecklistResponse } from '@shared/api/contracts'
import { decklistRejectionCauses } from './decklist-rejection'
import { decklistDialect, pastedLinkHost, type DeckLinkHost } from './decklist-dialect'
import { loadCardIndex } from './card-index'
import {
  decklistNames,
  describeUnresolvedName,
  namedCopies,
  removeCardLines,
  replaceCardName,
  unresolvedCardNames,
  unresolvedNameKinds,
  type UnresolvedName,
} from './unresolved-card-names'
import {
  commanderCandidates,
  formatDecklist,
  parseDecklist,
  selectCommanders,
  validateDecklist,
  type DecklistChecker,
} from './parse-decklist'

export interface DecklistCheckState {
  text: string
  checking: boolean
  /** The caller is committing the checked deck. */
  saving: boolean
  /** The resolved list once the text checks clean. */
  deck: ParseDecklistResponse | null
  errors: string[]
  unresolved: UnresolvedName[]
  /** Unresolved names the player chose to leave out. */
  leftOut: string[]
  suggestionsAccepted: number
  /** Main-deck row chosen as commander, `''` for none. */
  commanderIndex: string
  partnerIndex: string
}

/** The format a deck is committed for: its size and commander rules. */
type DecklistFormat = 'Commander' | 'Timeless'

export const PASTED_LINK_MESSAGE =
  'That’s a link, not a deck list. Open the deck on that site, export it as text, and paste the text here.'

const INITIAL: DecklistCheckState = {
  text: '',
  checking: false,
  saving: false,
  deck: null,
  errors: [],
  unresolved: [],
  leftOut: [],
  suggestionsAccepted: 0,
  commanderIndex: '',
  partnerIndex: '',
}

export class DecklistCheck {
  private state = INITIAL
  private version = 0
  /** Cards on the lines the player left out, and whether the first line was one. */
  private leftOutCopies = 0
  private leftOutFirstLine = false
  private readonly listeners = new Set<() => void>()
  readonly source: DeckListSource
  private readonly checker: DecklistChecker | undefined
  /** The format the list is imported for; undefined where either is open. */
  private readonly format: DecklistFormat | undefined

  /** [checker] replaces the browser engine in tests. */
  constructor(source: DeckListSource, checker?: DecklistChecker, format?: DecklistFormat) {
    this.source = source
    this.checker = checker
    this.format = format
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  getState = (): DecklistCheckState => this.state

  /** Drops any check in flight; its result is ignored. */
  dispose(): void {
    this.version += 1
  }

  /** Drops any check in flight and clears its refusal. */
  invalidate(): void {
    this.restart()
  }

  /** New text drops the deck checked from the old text. */
  setText(text: string): void {
    this.forgetLeftOut()
    this.restart({ text, deck: null })
  }

  setCommander(index: string): void {
    this.restart({ commanderIndex: index, partnerIndex: '' })
  }

  setPartner(index: string): void {
    this.restart({ partnerIndex: index })
  }

  /**
   * Checks [text] and resolves to the deck when it checks clean. A recheck after a
   * recovery action is not a new paste, so its refusal is shown but not reported again.
   */
  async check(text = this.state.text, recovery = false): Promise<ParseDecklistResponse | null> {
    if (!text.trim()) {
      this.restart()
      return null
    }
    const version = ++this.version
    const linkHost = pastedLinkHost(text)
    if (linkHost) {
      this.reject('parse', [PASTED_LINK_MESSAGE], { text, report: !recovery, linkHost })
      return null
    }
    this.set({ checking: true, errors: [], unresolved: [] })
    try {
      const result = await parseDecklist(text, this.checker)
      if (version !== this.version) {
        return null
      }
      if (result.ok) {
        // A recheck of a checked list keeps the player's choice, none included.
        const choice =
          recovery && this.state.deck
            ? keptCommanders(this.state, result.deck)
            : this.firstLineCommander(text, result.deck)
        this.set({ deck: result.deck, ...choice })
        return result.deck
      }
      const names = await recoverableNames(text, result.errors)
      if (version === this.version) {
        this.reject('parse', result.errors, { text, names, report: !recovery })
      }
      return null
    } finally {
      if (version === this.version) {
        this.set({ checking: false })
      }
    }
  }

  /** Uses each name's suggestion and checks the result. */
  acceptSuggestions(names: UnresolvedName[]): Promise<ParseDecklistResponse | null> {
    let text = this.state.text
    for (const { name, suggestion } of names) {
      if (suggestion) {
        text = replaceCardName(text, name, suggestion)
      }
    }
    trackDeckImportUnresolved({
      source: this.source,
      action: names.length === 1 ? 'suggestion' : 'all_suggestions',
      kinds: unresolvedNameKinds(names),
    })
    this.set({ suggestionsAccepted: this.state.suggestionsAccepted + names.length })
    return this.recheck(text)
  }

  /** Leaves the unresolved names out and checks the result. */
  continueWithout(): Promise<ParseDecklistResponse | null> {
    const names = this.state.unresolved.map(({ name }) => name)
    trackDeckImportUnresolved({
      source: this.source,
      action: 'without',
      kinds: unresolvedNameKinds(this.state.unresolved),
    })
    this.leftOutCopies += namedCopies(this.state.text, names)
    const first = firstLine(this.state.text)
    this.leftOutFirstLine ||= names.some((name) => decklistNames(first, name))
    this.set({ leftOut: [...this.state.leftOut, ...names] })
    return this.recheck(removeCardLines(this.state.text, names))
  }

  /**
   * Applies the chosen commanders and [format]'s rules to the checked deck, validates it
   * and hands it to [commit]. A refusal or a failed commit is shown in place.
   */
  async submit(
    format: DecklistFormat | undefined,
    commit: (deck: ParseDecklistResponse) => void | Promise<void>,
  ): Promise<void> {
    const selected = this.selectedDeck()
    if (!selected) {
      return
    }
    const version = ++this.version
    this.set({ checking: true, errors: [] })
    try {
      const refusal = format ? formatRefusal(selected, format) : null
      if (refusal) {
        this.reject('prepare', [refusal])
        return
      }
      const validation = await validateDecklist(formatDecklist(selected), undefined, this.checker)
      if (version !== this.version) {
        return
      }
      if (!validation.ok) {
        this.reject('validate', validation.errors)
        return
      }
      trackDeckPaste({
        source: this.source,
        format: decklistDialect(this.state.text),
        cardCount: [...selected.mainboard, ...selected.sideboard, ...selected.commandZone].reduce(
          (total, card) => total + card.quantity,
          0,
        ),
        inputLength: this.state.text.length,
        lineCount: nonBlankLineCount(this.state.text),
        suggestionsAccepted: this.state.suggestionsAccepted,
        namesLeftOut: this.state.leftOut.length,
      })
      this.set({ saving: true })
      await commit(selected)
    } catch (cause) {
      if (version === this.version) {
        trackDeckImportException({
          source: this.source,
          inputLength: this.state.text.length,
          lineCount: nonBlankLineCount(this.state.text),
        })
        this.set({
          errors: [
            cause instanceof Error ? cause.message : 'Could not import your deck. Try again.',
          ],
        })
      }
    } finally {
      this.set({ saving: false })
      if (version === this.version) {
        this.set({ checking: false })
      }
    }
  }

  /** Back to an empty paste. */
  reset(): void {
    this.version += 1
    this.forgetLeftOut()
    this.set({ ...INITIAL, saving: this.state.saving })
  }

  private selectedDeck(): ParseDecklistResponse | null {
    const { deck, commanderIndex, partnerIndex } = this.state
    if (!deck || deck.commandZone.length || commanderIndex === '') {
      return deck
    }
    return selectCommanders(
      deck,
      [commanderIndex, partnerIndex].filter((index) => index !== '').map(Number),
    )
  }

  /**
   * The commander to offer for a list that names none: the first pasted line, when it is
   * one copy of a card that can lead a deck, as exports that carry no commander heading
   * list it. Only for a Commander import, or a 100-card list where the format is open.
   */
  private firstLineCommander(text: string, deck: ParseDecklistResponse): CommanderIndexes {
    const size = deck.mainboard.reduce((total, card) => total + card.quantity, this.leftOutCopies)
    const offered = this.format === 'Commander' || (!this.format && size === 100)
    const first = deck.mainboard[0]
    const leads =
      offered &&
      !deck.commandZone.length &&
      !this.leftOutFirstLine &&
      first?.quantity === 1 &&
      commanderCandidates(deck.mainboard).some(({ index }) => index === 0) &&
      // The first row is a later line's card when the first line went to another section.
      decklistNames(firstLine(text).toLowerCase(), first.card.name.toLowerCase())
    return { commanderIndex: leads ? '0' : '', partnerIndex: '' }
  }

  private forgetLeftOut(): void {
    this.leftOutCopies = 0
    this.leftOutFirstLine = false
  }

  private recheck(text: string): Promise<ParseDecklistResponse | null> {
    this.set({ text })
    return this.check(text, true)
  }

  private restart(patch: Partial<DecklistCheckState> = {}): void {
    this.version += 1
    this.set({ checking: false, errors: [], unresolved: [], ...patch })
  }

  /**
   * Shows a refusal and reports it unless [report] is false; [names] the unresolved
   * panel offers are not repeated as errors.
   */
  private reject(
    stage: 'parse' | 'prepare' | 'validate',
    rejection: string[],
    {
      text = this.state.text,
      names = [],
      report = true,
      linkHost,
    }: { text?: string; names?: UnresolvedName[]; report?: boolean; linkHost?: DeckLinkHost } = {},
  ): void {
    const offered = new Set(names.map(({ name }) => `Card not found: ${name}`))
    this.set({
      checking: false,
      unresolved: names,
      errors: rejection.filter((error) => !offered.has(error)),
    })
    if (!report) {
      return
    }
    trackDeckImportRejected({
      source: this.source,
      stage,
      causes: linkHost ? { link: 1 } : decklistRejectionCauses(rejection),
      errorCount: rejection.length,
      inputLength: text.length,
      lineCount: nonBlankLineCount(text),
      unresolved: unresolvedNameKinds(names),
      linkHost,
    })
  }

  private set(patch: Partial<DecklistCheckState>): void {
    this.state = { ...this.state, ...patch }
    for (const listener of this.listeners) {
      listener()
    }
  }
}

/** One check per mounted view, dropped with it. */
export function useDecklistCheck(
  source: DeckListSource,
  checker?: DecklistChecker,
  format?: DecklistFormat,
): [DecklistCheckState, DecklistCheck] {
  const [check] = useState(() => new DecklistCheck(source, checker, format))
  const state = useSyncExternalStore(check.subscribe, check.getState, check.getState)
  useEffect(() => () => check.dispose(), [check])
  return [state, check]
}

type CommanderIndexes = Pick<DecklistCheckState, 'commanderIndex' | 'partnerIndex'>

/** The chosen commanders at their rows in [deck]; a card no longer there is dropped. */
function keptCommanders(state: DecklistCheckState, deck: ParseDecklistResponse): CommanderIndexes {
  const rowIn = (index: string) => {
    const name = index && state.deck?.mainboard[Number(index)]?.card.name
    const row = deck.mainboard.findIndex((card) => card.card.name === name)
    return row < 0 ? '' : String(row)
  }
  const commanderIndex = rowIn(state.commanderIndex)
  return { commanderIndex, partnerIndex: commanderIndex && rowIn(state.partnerIndex) }
}

function firstLine(text: string): string {
  return text.split('\n').find((line) => line.trim()) ?? ''
}

/** The size or commander rule [deck] breaks for [format], or null. */
function formatRefusal(deck: ParseDecklistResponse, format: DecklistFormat): string | null {
  const mainCount = deck.mainboard.reduce((total, card) => total + card.quantity, 0)
  const commandCount = deck.commandZone.reduce((total, card) => total + card.quantity, 0)
  if (format === 'Commander' && !commandCount) {
    return 'Choose a commander for this deck.'
  }
  if (format === 'Timeless' && commandCount) {
    return 'Choose Commander to import a deck with a commander.'
  }
  if (format === 'Commander' ? mainCount + commandCount !== 100 : mainCount < 60) {
    return format === 'Commander'
      ? 'Commander decks need 100 cards including the commanders.'
      : 'Constructed decks need at least 60 main-deck cards. Sideboard cards do not count.'
  }
  return null
}

/**
 * Unresolved names the player can fix in the pasted text. A name the text does not
 * visibly contain keeps its plain error instead.
 */
async function recoverableNames(text: string, rejection: string[]): Promise<UnresolvedName[]> {
  const names = unresolvedCardNames(rejection).filter((name) => decklistNames(text, name))
  if (!names.length) {
    return []
  }
  const index = await loadCardIndex().catch(() => null)
  return index ? names.map((name) => describeUnresolvedName(index, name)) : []
}

function nonBlankLineCount(text: string): number {
  return text.split('\n').filter((line) => line.trim()).length
}
