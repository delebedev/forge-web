package forge.web.browser.cards.help

import forge.game.keyword.Keyword
import forge.game.keyword.KeywordWithCostInterface

internal val manaSymbols = Regex("""(?:\{[0-9WUBRGCSPXYZ/]+\})+""")

/** Forge's own explanation of each keyword it has one for. */
fun forgeMechanicHelp(keywords: Iterable<String>): List<GreMechanicHelpDto> =
    keywords.mapNotNull { raw ->
        runCatching {
            val instance = Keyword.getInstance(raw)
            if (instance.keyword == Keyword.UNDEFINED) return@runCatching null
            val reminder = instance.reminderText.takeIf { it.isNotBlank() } ?: return@runCatching null
            val withCost = instance as? KeywordWithCostInterface
            val simpleCost = withCost?.takeUnless { it.isComplexCost }?.titleCost
            val title = if (simpleCost == null) instance.title else withCost.titleWithoutCost
            val description = reminder.withoutLeadingCost(simpleCost)
            val protection = instance.keyword == Keyword.PROTECTION
            GreMechanicHelpDto(
                keyword = instance.keyword.toString(),
                title = if (protection) title.replace("Protection from from ", "Protection from ") else title,
                description = if (protection) description.replace(" by from ", " by ") else description,
                cost = simpleCost?.toDisplayKeywordManaCost(),
            )
        }.getOrNull()
    }

private fun String.withoutLeadingCost(cost: String?): String = cost?.let { removePrefix("$it, ").removePrefix("$it: ") } ?: this

private fun String.toDisplayKeywordManaCost(): String = if (startsWith("{")) this else split(Regex("\\s+")).joinToString("") { "{$it}" }

/** Forge's explanation of one keyword, unless its wording still holds an unfilled template. */
internal fun forgeHelp(raw: String): GreMechanicHelpDto? =
    forgeMechanicHelp(listOf(raw)).singleOrNull()?.takeUnless { '%' in it.description || '<' in it.description }
