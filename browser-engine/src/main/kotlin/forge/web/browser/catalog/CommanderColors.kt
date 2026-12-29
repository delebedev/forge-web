package forge.web.browser.catalog

import forge.StaticData
import forge.card.CardRules
import forge.card.ColorSet
import forge.card.MagicColor
import forge.deck.Deck
import forge.deck.DeckFormat
import forge.deck.DeckRule
import forge.deck.DeckRuleColorIdentity
import forge.deck.DeckSection
import forge.item.PaperCard
import kotlinx.serialization.Serializable

/**
 * What Forge says about color, as columns beside the index's cards. A color set is one base-32 digit
 * of Forge's mask (W 1, U 2, B 4, R 8, G 16), so `0` is colorless; [UNKNOWN] is a card Forge lacks.
 */
@Serializable
internal data class CommanderColors(
    /** One digit per card. */
    val colorIdentity: String,
    /**
     * Each card's own digit, then one per linked face: the colors its mana cost or color indicator
     * gives it, before abilities such as Devoid.
     */
    val faceColors: String,
    /**
     * For a commander's row, the rows outside its color identity that Forge still lets it have: the
     * first row, then the distance to each next one, which compresses to a third less.
     */
    val offIdentity: Map<Int, List<Int>>,
    /** Rows of the commanders whose colors depend on the rest of the deck. */
    val openIdentity: List<Int>,
) {
    companion object {
        /** The cards of the index in order, each with the names of its linked faces. */
        fun of(rows: List<Pair<String, List<String>>>): CommanderColors {
            val papers = rows.map { (name) -> StaticData.instance().commonCards.getCard(name) }
            val commanders = papers.indices.filter { papers[it]?.rules?.canBeCommander() == true }
            val (open, settled) = commanders.partition { papers[it]!!.rules.addsWildCardColor }
            return CommanderColors(
                colorIdentity = papers.joinToString("") { digit(it?.rules?.colorIdentity) },
                faceColors =
                    rows.indices.joinToString("") { row ->
                        digit(papers[row]?.rules?.color) + rows[row].second.joinToString("") { digit(papers[row]?.rules?.faceColor(it)) }
                    },
                offIdentity = settled.associateWith { offIdentity(papers[it]!!, papers) }.filterValues { it.isNotEmpty() },
                openIdentity = open,
            )
        }

        private const val UNKNOWN = "?"

        private fun digit(colors: ColorSet?) = colors?.color?.toString(32) ?: UNKNOWN

        private fun CardRules.faceColor(name: String): ColorSet? = allFaces.firstOrNull { it.name == name }?.color

        private fun offIdentity(
            commander: PaperCard,
            cards: List<PaperCard?>,
        ): List<Int> {
            val choices = choices(commander).map { it to DeckFormat.Commander.isLegalCardForCommanderPredicate(listOf(it)) }
            val colors = commander.rules.colorIdentity.color.toInt()
            val rows =
                cards.indices.filter { row ->
                    val card = cards[row]
                    card != null &&
                        !card.rules.colorIdentity.hasNoColorsExcept(colors) &&
                        // The predicate also offers second commanders and leaves out a colorless commander's basic lands.
                        choices.any { (choice, offered) ->
                            (offered.test(card) || card.rules.type.isBasicLand) && allows(choice, card)
                        }
                }
            return rows.zip(listOf(0) + rows, Int::minus)
        }

        /** The commander, and again with every extra color that its own rule lets the player choose. */
        private fun choices(commander: PaperCard): List<PaperCard> {
            val extra = DeckRule.parseAll(commander).filterIsInstance<DeckRuleColorIdentity>().maxOfOrNull { it.additionalColorCount } ?: 0
            val colors = (1..MagicColor.ALL_COLORS).map(ColorSet::fromMask).filter { it.countColors() <= extra }
            return listOf(commander) + colors.map(commander::copyWithMarkedColors)
        }

        /** Forge's own check of a deck of only the two. */
        private fun allows(
            commander: PaperCard,
            card: PaperCard,
        ): Boolean {
            val deck = Deck()
            deck.getOrCreate(DeckSection.Commander).add(commander)
            deck.main.add(card)
            return DeckFormat.Commander.getCommanderConformanceProblem(deck) == null
        }
    }
}
