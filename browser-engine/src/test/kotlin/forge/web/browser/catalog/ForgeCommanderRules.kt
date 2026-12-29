package forge.web.browser.catalog

import forge.StaticData
import forge.deck.Deck
import forge.deck.DeckFormat
import forge.deck.DeckRule
import forge.deck.DeckRuleColorIdentity
import forge.deck.DeckSection
import forge.item.PaperCard
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import leyline.bridge.bootstrap.DeckLoader
import leyline.bridge.bootstrap.GameBootstrap
import leyline.domain.DeckCard
import leyline.domain.deck.DeckCards
import leyline.domain.deck.DeckSource
import leyline.game.data.ForgeCardRepository
import java.io.File
import java.util.Base64
import java.util.BitSet

/**
 * The whole card index beside Forge's own answers about it, for `tools/commander-check.ts` to compare
 * with the page's. Cards are row numbers. The cards a commander may have come from Forge's final deck
 * check over the catalog, not from the predicate the index is built with.
 */
@Serializable
private data class ForgeCommanderRules(
    /** Commanders with the same answer, and the cards their deck may have as the bits of [cards]. */
    val allowed: List<Allowed>,
    /** Every two commanders that can lead a deck together. */
    val pairs: List<List<Int>>,
) {
    @Serializable
    data class Allowed(val commanders: List<Int>, val cards: String)
}

fun main(args: Array<String>) {
    GameBootstrap.initializeCardDatabase(quiet = true, lazyCards = true)
    val index = BrowserCardIndex.write(ForgeCardRepository.open(), "check")
    val cards =
        Json.parseToJsonElement(index).jsonObject.getValue("cards").jsonArray.map {
            checkNotNull(StaticData.instance().commonCards.getCard(it.jsonObject.getValue("name").jsonPrimitive.content))
        }
    val commanders = cards.indices.filter { cards[it].rules.canBeCommander() }
    val decks = CommanderDecks(cards)
    val rules =
        ForgeCommanderRules(
            allowed =
                commanders.filterNot { cards[it].rules.addsWildCardColor }.groupBy { decks.allowed(cards[it]) }.map { (allowed, rows) ->
                    ForgeCommanderRules.Allowed(rows, Base64.getEncoder().encodeToString(allowed.toByteArray()))
                },
            pairs =
                commanders.flatMap { a ->
                    commanders.filter { b -> a < b && cards[a].rules.canBePartnerCommanders(cards[b].rules) }.map { listOf(a, it) }
                },
        )
    val directory = File(args.single()).apply { mkdirs() }
    directory.resolve("card-index.json").writeText(index)
    directory.resolve("forge.json").writeText(Json.encodeToString(rules))
}

/** Asks Forge's deck check about every card of the catalog at once. */
private class CommanderDecks(private val cards: List<PaperCard>) {
    private val rows = cards.withIndex().associate { (row, card) -> card.name to row }

    // A colorless commander takes one kind of basic land, so each is asked about alone.
    private val basics = cards.filter { it.rules.type.isBasicLand }
    private val others = Deck().apply { cards.filterNot { it.rules.type.isBasicLand }.forEach(main::add) }

    // Cards of one color identity call for the same choice of a commander that lets the player pick a color.
    private val byColors = cards.groupBy { if (it.rules.type.isBasicLand) it.name else it.rules.colorIdentity }.values

    fun allowed(commander: PaperCard): BitSet =
        if (DeckRule.parseAll(commander).any { it is DeckRuleColorIdentity }) allowedByRule(commander) else allowedByColors(commander)

    /** The commander has a color rule of its own: load real decks, which also makes the player's choice. */
    private fun allowedByRule(commander: PaperCard): BitSet {
        val allowed = BitSet()
        for (group in byColors) {
            val main = group.map { DeckCard(rows.getValue(it.name), 1) }
            val source = DeckSource.Cards(DeckCards(main, commandZone = listOf(DeckCard(rows.getValue(commander.name), 1))))
            val problem = DeckFormat.Commander.getCommanderConformanceProblem(DeckLoader.load(source) { cards[it].name })
            if (problem != null && !problem.startsWith(OFF_COLOR)) continue
            val refused = problem?.lines()?.toSet().orEmpty()
            group.filterNot { it.name in refused }.forEach { allowed.set(rows.getValue(it.name)) }
        }
        return allowed
    }

    private fun allowedByColors(commander: PaperCard): BitSet {
        val allowed = BitSet()
        val problem = problem(others, commander)
        if (problem != null && !problem.startsWith(OFF_COLOR)) return allowed
        allowed.set(0, cards.size)
        problem?.removePrefix(OFF_COLOR)?.lines()?.filter(String::isNotEmpty)?.forEach { allowed.clear(rows.getValue(it)) }
        for (basic in basics) {
            if (problem(Deck().apply { main.add(basic) }, commander) != null) allowed.clear(rows.getValue(basic.name))
        }
        return allowed
    }

    private fun problem(
        deck: Deck,
        commander: PaperCard,
    ): String? {
        deck.getOrCreate(DeckSection.Commander).apply {
            clear()
            add(commander)
        }
        return DeckFormat.Commander.getCommanderConformanceProblem(deck)
    }

    private companion object {
        const val OFF_COLOR = "contains one or more cards that do not match the commanders color identity:"
    }
}
