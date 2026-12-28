package forge.web.browser.cards

import forge.deck.Deck
import forge.deck.DeckSection
import forge.game.card.Card
import forge.game.keyword.Companion
import forge.game.keyword.Keyword
import forge.game.zone.ZoneType
import leyline.bridge.CompanionAction
import leyline.bridge.bootstrap.ForgeGames
import leyline.bridge.bootstrap.designatedCompanion
import leyline.domain.deck.DeckCards
import leyline.domain.deck.DecklistException

internal fun DeckCards.checkDesignation() {
    if (companions.isEmpty()) return
    if (companions.singleOrNull()?.quantity != 1) {
        throw DecklistException(listOf("Choose exactly one companion outside the starting deck."))
    }
    if (commandZone.isEmpty()) throw DecklistException(listOf("Choose a commander before adding a companion."))
}

internal fun companionProblem(deck: Deck): String? {
    val name = deck.designatedCompanion ?: return null
    val choice =
        deck.get(DeckSection.Sideboard)?.toFlatList().orEmpty()
            .firstOrNull { it.name == name && it.rules.hasStartOfKeyword("Companion:") }
            ?: return "cannot use $name as a companion. Choose a card with Companion"
    // Forge's Commander.txt BannedAsCompanion is separate from the main deck ban list.
    if (name == "Lutri, the Spellchaser") return "cannot use $name as a companion in Commander"
    val starting = deck.main.toFlatList() + deck.commanders
    if (starting.any { it.name == name }) return "already includes $name. Remove it from the starting deck first"

    // Match assigns before it initializes the command zone. Run the same Forge check with
    // commanders in the library so every restriction sees the complete starting deck.
    val game = ForgeGames.createDeckGame(listOf(deck, deck), "commander", emptySet())
    val player = game.players.first()
    val candidate = Card.fromPaperCard(choice, player)
    player.getZone(ZoneType.Sideboard).add(candidate)
    starting.forEach { player.getZone(ZoneType.Library).add(Card.fromPaperCard(it, player)) }
    player.assignCompanion(game, player.controller)
    if (CompanionAction.chosenCard(player)?.name == name) return null
    val keyword = candidate.getKeywords(Keyword.COMPANION).filterIsInstance<Companion>().firstOrNull()
    val reason = keyword?.description?.substringBefore(" (")?.trimEnd('.') ?: "Choose another companion"
    return "does not meet $name’s condition (including commanders). $reason"
}
