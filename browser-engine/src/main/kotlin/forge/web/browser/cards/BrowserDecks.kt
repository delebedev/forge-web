package forge.web.browser.cards

import forge.deck.CommanderBracketCalculator
import forge.deck.Deck
import forge.deck.DeckFormat
import forge.deck.DeckSection
import forge.localinstance.properties.ForgeConstants
import kotlinx.serialization.Serializable
import leyline.bridge.bootstrap.DeckLoader
import leyline.bridge.bootstrap.DeckRealizationException
import leyline.domain.DeckCard
import leyline.domain.deck.DeckSource
import leyline.domain.deck.DecklistException
import leyline.domain.deck.parseDecklist
import leyline.game.data.CardRepository
import leyline.game.data.ForgeCardRepository
import java.io.File

internal object BrowserDecks {
    private const val MAX_TEXT_LENGTH = 32_768
    const val MAX_CARDS = 500L

    @Serializable
    data class Row(val name: String, val quantity: Int, val printing: Printing? = null)

    @Serializable
    data class ParsedRow(
        val name: String,
        val quantity: Int,
        val section: String,
        val resolved: Boolean,
        val sourceLine: Int? = null,
        val printing: Printing? = null,
    )

    @Serializable
    data class Bracket(val minimum: Int, val explanation: String)

    @Serializable
    data class Checked(
        val mainboard: List<Row> = emptyList(),
        val sideboard: List<Row> = emptyList(),
        val commandZone: List<Row> = emptyList(),
        val companions: List<Row> = emptyList(),
        val errors: List<String> = emptyList(),
        val bracket: Bracket? = null,
        val partial: List<ParsedRow> = emptyList(),
    )

    // Forge treats absent lists as empty, which could make any deck look like bracket 1.
    private val hasBracketData by lazy {
        listOf(
            ForgeConstants.COMMANDER_BRACKET_GAMECHANGERS_FILE,
            ForgeConstants.COMMANDER_BRACKET_MASS_LAND_DENIAL_FILE,
            ForgeConstants.COMMANDER_BRACKET_EXTRA_TURNS_FILE,
            ForgeConstants.COMMANDER_BRACKET_CHAINED_EXTRA_TURNS_FILE,
            ForgeConstants.COMMANDER_BRACKET_COMBOS_FILE,
        ).all { File(it).length() > 0 }
    }

    private fun bracket(deck: Deck): Bracket? {
        if (!hasBracketData) return null
        val result = CommanderBracketCalculator.calculate(deck)
        return Bracket(result.bracket, result.toExplanation().trim())
    }

    /**
     * Applies the product's decklist rules: `import` resolves a pasted list, otherwise the
     * list is validated for [gameType]. An imported list its commanders make illegal comes
     * back with both its rows and its errors. Rows name cards; runtime identities stay in the engine.
     */
    fun check(
        cards: CardRepository,
        text: String,
        gameType: String?,
        import: Boolean,
        printings: PrintingCatalog? = null,
    ): Checked =
        try {
            val (deck, problems, parsed) =
                if (import) cards.importWebDecklist(text) else ImportedWebDeck(cards.validateWebDecklist(text, gameType), emptyList())
            val minimum =
                if (!import && gameType == "commander") {
                    bracket(DeckLoader.load(DeckSource.Cards(deck), cards::findNameByGrpId))
                } else {
                    null
                }

            val selected = parsed?.let { printings?.resolve(cards, it) }.orEmpty()

            fun rows(entries: List<DeckCard>) =
                entries.map {
                    Row(
                        checkNotNull(cards.findNameByGrpId(it.grpId)),
                        it.quantity,
                        selected[it.grpId],
                    )
                }
            Checked(rows(deck.mainDeck), rows(deck.sideboard), rows(deck.commandZone), rows(deck.companions), problems, minimum)
        } catch (partial: PartialWebDeck) {
            Checked(
                errors = partial.rows.mapNotNull { (entry, name) -> if (name == null) "Card not found: ${entry.name}" else null },
                partial =
                    partial.rows.mapIndexed { index, (entry, name) ->
                        ParsedRow(
                            name ?: entry.name,
                            entry.quantity,
                            entry.section.name.lowercase(),
                            name != null,
                            partial.sourceLines?.get(index),
                            entry.setCode?.let { set -> entry.collectorNumber?.let { number -> Printing(set, number) } },
                        )
                    },
            )
        } catch (error: DecklistException) {
            Checked(errors = error.errors)
        } catch (error: IllegalArgumentException) {
            Checked(errors = listOf(error.message ?: "Could not parse decklist"))
        }

    @Serializable
    data class Rejection(val seat: Int, val problem: String, val detail: String)

    /**
     * Checks both launch decks and names the first unplayable seat. A missing commander has
     * its own [Rejection.problem] so the player can be told exactly what to fix.
     */
    fun rejection(
        decks: List<String>,
        commander: Boolean,
        draft: Boolean = false,
        cards: CardRepository? = null,
    ): Rejection? =
        decks.withIndex().firstNotNullOfOrNull { (index, text) ->
            val detail =
                try {
                    if (hasCompanion(text)) {
                        require(!draft) { "Companions are unavailable in Limited." }
                        val deck = checkNotNull(cards).validateWebDecklist(text, if (commander) "commander" else "constructed")
                        val main = deck.mainDeck.sumOf { it.quantity.toLong() }
                        if (commander) {
                            require(main + deck.commandZone.size == 100L) {
                                "Commander needs 100 cards including commanders, plus the companion."
                            }
                        } else {
                            val minimum = DeckFormat.Constructed.mainRange.minimum
                            require(main >= minimum) { "Constructed needs at least $minimum main-deck cards." }
                        }
                    } else {
                        validate(text, commander, draft, cards)
                    }
                    null
                } catch (error: IllegalArgumentException) {
                    error.message.orEmpty()
                } catch (error: DecklistException) {
                    error.message.orEmpty()
                } catch (error: DeckRealizationException) {
                    error.message.orEmpty()
                }
            detail?.let {
                Rejection(index + 1, if (it == NO_COMMANDER) "no-commander" else "invalid", it)
            }
        }

    private fun hasCompanion(text: String) = text.lineSequence().any { it.trim().equals("[Companion]", ignoreCase = true) }

    fun source(
        text: String,
        cards: CardRepository?,
        printings: PrintingCatalog? = null,
    ): DeckSource {
        // The Web exporter writes Arena suffixes, which Forge text treats as part of the name.
        if (!hasCompanion(text) && !printingSuffix.containsMatchIn(text)) return DeckSource.ForgeText(text)
        val list = parseDecklist(text)
        val deck =
            if (printings != null && cards is ForgeCardRepository) {
                printings.forMatch(cards, list)
            } else {
                checkNotNull(cards).resolveWebDecklist(list)
            }
        return DeckSource.Cards(deck)
    }

    private val printingSuffix = Regex("""\([A-Za-z0-9]+\) [^\s()]+\s*$""", RegexOption.MULTILINE)

    private const val NO_COMMANDER = "Commander section is empty"

    fun validate(
        text: String,
        commander: Boolean = false,
        draft: Boolean = false,
        repository: CardRepository? = null,
    ): Deck {
        require(text.isNotBlank()) { "Decklist is blank" }
        require(text.length <= MAX_TEXT_LENGTH) { "Decklist exceeds $MAX_TEXT_LENGTH characters" }

        val deck = DeckLoader.load(source(text, repository)) { repository?.findNameByGrpId(it) }
        var mainCards = 0L
        var commanderCards = 0L
        var totalCards = 0L
        val supportedSections =
            if (commander) {
                setOf(DeckSection.Main, DeckSection.Sideboard, DeckSection.Commander)
            } else {
                setOf(DeckSection.Main, DeckSection.Sideboard)
            }
        for ((section, cards) in deck) {
            for ((_, quantity) in cards) {
                require(section in supportedSections) { "Unsupported deck section: ${section.name}" }
                require(quantity > 0) { "Deck contains a non-positive card quantity" }
                totalCards += quantity.toLong()
                require(totalCards <= MAX_CARDS) { "Deck contains more than $MAX_CARDS cards" }
                if (section == DeckSection.Main) mainCards += quantity.toLong()
                if (section == DeckSection.Commander) commanderCards += quantity.toLong()
            }
        }
        require(mainCards > 0) { "Deck main section is empty" }
        if (draft) require(mainCards >= 40) { "Limited decks need at least 40 main-deck cards" }
        if (commander) {
            require(commanderCards > 0) { NO_COMMANDER }
            require(deck.get(DeckSection.Commander).all { it.value == 1 }) {
                "Commanders must each have exactly one copy"
            }
            commanderDeckProblem(deck)?.let { problem ->
                throw IllegalArgumentException("Commander deck $problem.")
            }
        }
        return deck
    }
}
