package forge.web.browser.cards

import forge.deck.Deck
import forge.deck.DeckFormat
import forge.deck.DeckSection
import forge.game.card.Card
import forge.game.keyword.Companion
import forge.game.keyword.Keyword
import forge.game.zone.ZoneType
import leyline.bridge.CompanionAction
import leyline.bridge.bootstrap.DeckLoader
import leyline.bridge.bootstrap.ForgeGames
import leyline.bridge.bootstrap.designatedCompanion
import leyline.domain.deck.DeckCards
import leyline.domain.deck.DeckSource
import leyline.domain.deck.DecklistException
import leyline.game.data.CardRepository

internal fun DeckCards.checkDesignation(cards: CardRepository) {
    if (companions.isEmpty()) return
    if (companions.singleOrNull()?.quantity != 1) {
        throw DecklistException(listOf("Choose exactly one companion outside the starting deck."))
    }
    // A list exported with the companion repeated in the sideboard still has only one copy.
    val choice = companions.single()
    val extra = if (sideboard.any { it.grpId == choice.grpId }) 0 else 1
    val total = (mainDeck + commandZone + sideboard).sumOf { it.quantity.toLong() } + extra
    if (total > BrowserDecks.MAX_CARDS) {
        throw DecklistException(listOf("Deck contains more than ${BrowserDecks.MAX_CARDS} cards"))
    }
    if (commandZone.isEmpty()) {
        val deck = DeckLoader.load(DeckSource.Cards(this), cards::findNameByGrpId)
        val limit = DeckFormat.Constructed.sideRange.maximum
        if (deck.get(DeckSection.Sideboard).countAll() > limit) {
            throw DecklistException(listOf("The sideboard holds at most $limit cards including the companion."))
        }
        companionProblem(deck, DeckFormat.Constructed)?.let { throw DecklistException(listOf("Constructed deck $it.")) }
    }
}

internal fun companionProblem(
    deck: Deck,
    format: DeckFormat,
): String? {
    val commander = format == DeckFormat.Commander
    val name = deck.designatedCompanion
    val options = deck.get(DeckSection.Sideboard)?.toFlatList().orEmpty().filter { it.rules.hasStartOfKeyword("Companion:") }
    if (name == null && options.isEmpty()) return null
    // Forge selects from the sideboard. Give every controller exactly the named option.
    val choice = options.singleOrNull()
    if (choice == null || choice.name != name) {
        return if (options.isEmpty()) {
            "cannot use $name as a companion. Choose a card with Companion"
        } else {
            "needs one explicit Companion section. Remove companion candidates from the sideboard"
        }
    }
    // Forge's Commander.txt BannedAsCompanion is separate from the main deck ban list.
    if (commander && name == "Lutri, the Spellchaser") return "cannot use $name as a companion in Commander"
    val starting = deck.main.toFlatList() + deck.commanders
    if (commander && starting.any { it.name == name }) return "already includes $name. Remove it from the starting deck first"

    // Match assigns before it initializes the command zone. Run the same Forge check with
    // commanders in the library so every restriction sees the complete starting deck.
    val game = ForgeGames.createDeckGame(listOf(deck, deck), if (commander) "commander" else "constructed", emptySet())
    val player = game.players.first()
    val candidate = Card.fromPaperCard(choice, player)
    player.getZone(ZoneType.Sideboard).add(candidate)
    starting.forEach { player.getZone(ZoneType.Library).add(Card.fromPaperCard(it, player)) }
    player.assignCompanion(game, player.controller)
    if (CompanionAction.chosenCard(player)?.name == name) return null
    val keyword = candidate.getKeywords(Keyword.COMPANION).filterIsInstance<Companion>().firstOrNull()
    val reason = keyword?.description?.substringBefore(" (")?.trimEnd('.') ?: "Choose another companion"
    val scope = if (commander) " (including commanders)" else ""
    return "does not meet $name’s condition$scope. $reason"
}
