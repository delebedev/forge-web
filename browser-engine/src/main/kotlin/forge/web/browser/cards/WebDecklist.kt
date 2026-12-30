package forge.web.browser.cards

import forge.StaticData
import forge.deck.DeckFormat
import leyline.domain.deck.DeckCards
import leyline.domain.deck.Decklist
import leyline.domain.deck.DecklistEntry
import leyline.domain.deck.DecklistException
import leyline.domain.deck.DecklistSection
import leyline.domain.deck.parseDecklist
import leyline.domain.deck.resolveCards
import leyline.game.data.CardRepository

/** Upper bound on decklist text size; a generous Commander list is well under this. */
private const val MAX_DECKLIST_CHARS = 20_000

fun forgeCanBeCommander(name: String): Boolean = StaticData.instance().commonCards.getCard(name)?.rules?.canBeCommander() == true

/** Parsed rows in order, paired with the engine's canonical name when resolved. */
internal class PartialWebDeck(
    val rows: List<Pair<DecklistEntry, String?>>,
    val sourceLines: List<Int>?,
) : Exception()

/** A readable import and what its commanders make illegal; the player settles that in the deck editor. */
internal data class ImportedWebDeck(
    val deck: DeckCards,
    val problems: List<String>,
    val parsed: Decklist? = null,
)

/**
 * Parse a Web import once. When a card name cannot be resolved, report the parser's rows
 * for repair; the repaired list must be checked again. Malformed lists reject the import.
 */
internal fun CardRepository.importWebDecklist(
    text: String,
    canBeCommander: (String) -> Boolean = ::forgeCanBeCommander,
    commanderProblem: (DeckCards) -> String? = { commanderDeckProblem(this, it) },
): ImportedWebDeck {
    val decklist = parseWebDecklist(text)
    val ids =
        decklist.entries
            .map { it.name to it.setCode }
            .distinct()
            .associateWith { (name, setCode) -> webDeckGrpId(name, setCode) }
    if (ids.values.any { it == null }) {
        throw PartialWebDeck(
            decklist.entries.map { entry ->
                entry to ids[entry.name to entry.setCode]?.let { checkNotNull(findNameByGrpId(it)) }
            },
            decklist.independentSourceLines(text),
        )
    }
    val resolved = decklist.resolveCards { name, setCode -> ids[name to setCode] }
    resolved.checkDesignation(this)
    val problems =
        try {
            validateCommanderCards(this, resolved, canBeCommander, commanderProblem = commanderProblem)
            emptyList()
        } catch (error: DecklistException) {
            error.errors
        }
    return ImportedWebDeck(resolved, problems, decklist)
}

/**
 * A source line is safe to edit when reading each line on its own yields the same ordered
 * entries as reading the whole list, ignoring sections set by context. The retry keeps such a
 * line as it was pasted and writes it under the section this first reading gave it.
 */
private fun Decklist.independentSourceLines(text: String): List<Int>? {
    val lines = mutableListOf<Int>()
    val rows = entries.iterator()
    text.lineSequence().forEachIndexed { index, line ->
        if (line.isBlank()) return@forEachIndexed
        val entry =
            try {
                parseDecklist(line).entries.single()
            } catch (_: DecklistException) {
                return@forEachIndexed
            }
        // Compare exact card identity and printing without treating the initial section as final.
        if (!rows.hasNext() || entry.copy(section = DecklistSection.Main) != rows.next().copy(section = DecklistSection.Main)) {
            return null
        }
        lines += index
    }
    return lines.takeUnless { rows.hasNext() }
}

/**
 * Validate a decklist for a game type: `constructed`, `commander`, `brawl` (a saved deck
 * format; its commander is optional), or null to infer from its command zone.
 */
fun CardRepository.validateWebDecklist(
    text: String,
    gameType: String?,
    canBeCommander: (String) -> Boolean = ::forgeCanBeCommander,
    commanderProblem: (DeckCards) -> String? = { commanderDeckProblem(this, it) },
    validateCopies: (DeckCards, DeckFormat) -> Unit = { deck, format -> validateDeckCopies(this, deck, format) },
): DeckCards {
    val cards = resolveWebDecklist(parseWebDecklist(text))
    if (cards.companions.isNotEmpty() && gameType == "brawl") {
        throw DecklistException(
            listOf("Companions are supported in Constructed and Commander."),
        )
    }
    val commanderRequired =
        when (gameType) {
            null -> false
            "constructed" -> {
                if (cards.commandZone.isNotEmpty()) {
                    throw DecklistException(listOf("Constructed decks cannot include a commander."))
                }
                false
            }
            "commander" -> true
            "brawl" -> false
            else -> throw DecklistException(listOf("Unsupported game format."))
        }
    cards.checkDesignation(this)
    validateCommanderCards(this, cards, canBeCommander, commanderRequired, commanderProblem)
    validateCopies(cards, deckCopyFormat(gameType ?: if (cards.commandZone.isNotEmpty()) "commander" else null))
    return cards
}

private fun parseWebDecklist(text: String): Decklist {
    require(text.isNotBlank()) { "empty decklist" }
    require(text.length <= MAX_DECKLIST_CHARS) { "decklist too large (max $MAX_DECKLIST_CHARS chars)" }
    return parseDecklist(text)
}

internal fun CardRepository.resolveWebDecklist(decklist: Decklist): DeckCards = decklist.resolveCards(::webDeckGrpId)

private fun CardRepository.webDeckGrpId(
    name: String,
    setCode: String?,
): Int? = setCode?.let { findDeckGrpIdByNameAndSet(name, it) } ?: findDeckGrpIdByName(name)

fun forgeHasCompanion(name: String): Boolean =
    StaticData.instance().commonCards.getCard(name)?.rules?.hasStartOfKeyword("Companion:") == true
