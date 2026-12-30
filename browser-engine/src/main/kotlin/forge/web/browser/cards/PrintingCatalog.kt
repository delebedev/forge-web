package forge.web.browser.cards

import kotlinx.serialization.Serializable
import leyline.domain.deck.Decklist
import leyline.domain.deck.resolveEntries
import leyline.game.data.CardRepository
import leyline.game.data.ForgeCardRepository
import leyline.game.data.registerPrinting

@Serializable
data class Printing(val setCode: String, val collectorNumber: String)

/** The release's image index owns the slot numbers. Only selected faces enter the engine. */
fun interface PrintingLookup {
    fun slot(
        name: String,
        setCode: String,
        collectorNumber: String,
    ): Int
}

internal class PrintingCatalog(private val lookup: PrintingLookup) {
    private val byFace = mutableMapOf<Int, Printing>()

    operator fun get(id: Int) = byFace[id]

    fun resolve(
        cards: CardRepository,
        list: Decklist,
    ): Map<Int, Printing> {
        val selected = mutableMapOf<Int, Printing>()
        for (entry in list.entries) {
            val set = entry.setCode?.uppercase() ?: continue
            val number = entry.collectorNumber ?: continue
            val parent = cards.findDeckGrpIdByName(entry.name) ?: continue
            if (parent in selected) continue
            val name = cards.findNameByGrpId(parent) ?: continue
            if (lookup.slot(name, set, number) >= 0) selected[parent] = Printing(set, number)
        }
        return selected
    }

    fun forMatch(
        cards: ForgeCardRepository,
        list: Decklist,
    ): leyline.domain.deck.DeckCards {
        val ids =
            resolve(cards, list).mapValues { (parent, printing) ->
                val name = checkNotNull(cards.findNameByGrpId(parent))
                val (set, number) = printing
                val id = cards.registerPrinting(lookup.slot(name, set, number), name, set, number)
                byFace[id] = printing
                for (face in cards.findLinkedFaces(id)) byFace[face] = printing
                id
            }
        return list.resolveEntries { entry ->
            cards.findDeckGrpIdByName(entry.name)?.let { ids[it] ?: it }
        }
    }
}
