package forge.web.browser.catalog

import forge.StaticData
import forge.deck.Deck
import forge.deck.DeckFormat
import forge.deck.DeckSection
import forge.item.PaperCard
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import leyline.bridge.bootstrap.GameBootstrap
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

    fun allowed(commander: PaperCard): BitSet {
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
