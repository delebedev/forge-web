package forge.web.browser.cards.help

import forge.card.ICardFace
import kotlinx.serialization.Serializable

private const val HELP_VERSION = 1

/** One explanation beside a card. */
@Serializable
data class GreMechanicHelpDto(
    val keyword: String,
    val title: String,
    val description: String,
    val cost: String? = null,
    val version: Int? = null,
    /** UTF-16 offset of the exact ` (description)` in this face's normalized rules. */
    val reminderAt: Int? = null,
)

/** An explanation that is true of a card, before anyone has looked at where the card prints it. */
internal class Explanation(
    val help: GreMechanicHelpDto,
    /** Whether a printed line, without its reminder, declares what [help] explains. */
    val declaredBy: (line: String) -> Boolean,
    /** Shown only in place of a reminder the card prints. */
    val onlyWithReminder: Boolean = false,
)

/** What the panel beside [face] explains, in the order its [text] prints it. */
internal fun cardHelp(
    face: ICardFace,
    text: String,
): List<GreMechanicHelpDto> = place(text, keywordHelp(face, text) + actionHelp(face, text))

/**
 * Finds the lines that declare each explanation. The printed text only locates an explanation; it never decides
 * whether the card has the ability. A reminder can leave the card only if it says exactly what the explanation says.
 */
private fun place(
    text: String,
    explanations: List<Explanation>,
): List<GreMechanicHelpDto> {
    val lines = text.lines()
    val offsets = lines.runningFold(0) { start, line -> start + line.length + 1 }
    val placed = mutableListOf<Pair<Int, GreMechanicHelpDto>>()
    for (explanation in explanations) {
        val reminder = " (${explanation.help.description})"
        for ((line, start) in lines.zip(offsets)) {
            if (line.endsWith(reminder) && explanation.declaredBy(line.removeSuffix(reminder))) {
                val reminderAt = start + line.length - reminder.length
                placed += start to explanation.help.copy(version = HELP_VERSION, reminderAt = reminderAt)
            } else if (!explanation.onlyWithReminder && '(' !in line && explanation.declaredBy(line)) {
                placed += start to explanation.help.copy(version = HELP_VERSION)
            }
        }
    }
    // One explanation per parameter set, but keep every unique removable occurrence.
    return placed.sortedBy { it.first }.map { it.second }.distinct()
}
