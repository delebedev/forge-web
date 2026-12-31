package forge.web.browser.cards.help

/**
 * A rules word explained wherever a card uses it. [spotted] is how cards write it, and [reminder] every form in which
 * they explain it, so that a printed explanation moves to the panel in the card's own words.
 */
private class Term(
    val title: String,
    val description: String,
    spotted: String = title.lowercase(),
    reminder: String? = null,
) {
    // Cards capitalise a word only where a sentence starts. A capital after it makes it part of a name: Treasure Vault.
    private val word = Regex("\\b(?:$spotted|${spotted.replaceFirstChar(Char::uppercase)})(?![\\w-]| [A-Z][a-z])")
    private val printed = reminder?.let(::Regex)

    fun findIn(rules: String): Int? = word.find(rules)?.range?.first

    fun isExplainedBy(reminder: String): Boolean = printed?.matches(reminder) == true
}

private fun token(
    title: String,
    ability: String,
    spotted: String = "$title tokens?",
) = Term(
    title,
    "An artifact token with \"$ability\"",
    spotted,
    "(?:It's an artifact|They're artifacts) with \"" +
        Regex.escape(ability).replace("this token", "\\E(?:this token|this artifact)\\Q") + "\"",
)

private const val LOOK = "Look at the top (?:card|\\w+ cards) of your library"

private val terms by lazy {
    listOf(
        Term("Deathtouch", "Any amount of damage a creature with deathtouch deals to a creature is enough to destroy it."),
        Term("Defender", "A creature with defender can't attack."),
        Term("Double strike", "A creature with double strike deals both first-strike and regular combat damage."),
        Term("First strike", "A creature with first strike deals combat damage before creatures without first strike."),
        Term("Flash", "You may cast a spell with flash any time you could cast an instant."),
        Term("Flying", "A creature with flying can't be blocked except by creatures with flying or reach."),
        Term("Haste", "A creature with haste can attack and {T} as soon as it comes under your control."),
        Term(
            "Hexproof",
            "A player or permanent with hexproof can't be the target of spells or abilities its opponents control.",
            // "Hexproof from monocolored" stops only some of them.
            spotted = "hexproof(?! from)",
        ),
        Term("Indestructible", "Damage and effects that say \"destroy\" don't destroy a permanent with indestructible."),
        Term(
            "Infect",
            "A creature with infect deals damage to creatures in the form of -1/-1 counters and to players in the form of " +
                "poison counters.",
        ),
        Term("Lifelink", "Damage dealt by a source with lifelink also causes its controller to gain that much life."),
        Term("Menace", "A creature with menace can't be blocked except by two or more creatures."),
        Term(
            "Prowess",
            "Whenever you cast a noncreature spell, a creature you control with prowess gets +1/+1 until end of turn.",
        ),
        Term("Reach", "A creature with reach can block creatures with flying."),
        Term(
            "Shroud",
            "A player or permanent with shroud can't be the target of spells or abilities.",
            reminder = "(?:It|They|You|This creature) can't be the targets? of spells or abilities\\.",
        ),
        Term("Trample", "A creature with trample can deal excess combat damage to the player or planeswalker it's attacking."),
        Term("Vigilance", "Attacking doesn't cause a creature with vigilance to tap."),
        Term(
            "Ward",
            "Whenever a permanent with ward becomes the target of a spell or ability an opponent controls, counter it " +
                "unless that player pays the ward cost.",
            spotted = "ward(?= ?[{—])",
        ),
        Term(
            "Protection",
            "A creature with protection from something can't be blocked, targeted, dealt damage, enchanted or equipped by it.",
            spotted = "protection(?= from)",
        ),
        Term(
            "Equip",
            "An equip ability attaches its Equipment to target creature you control. Activate it only as a sorcery.",
        ),
        token("Treasure", "{T}, Sacrifice this token: Add one mana of any color.", spotted = "Treasures?"),
        token("Food", "{2}, {T}, Sacrifice this token: You gain 3 life.", spotted = "Foods?"),
        token("Clue", "{2}, Sacrifice this token: Draw a card.", spotted = "Clues?"),
        token("Blood", "{1}, {T}, Discard a card, Sacrifice this token: Draw a card."),
        token(
            "Map",
            "{1}, {T}, Sacrifice this token: Target creature you control explores. Activate only as a sorcery.",
        ),
        token(
            "Lander",
            "{2}, {T}, Sacrifice this token: Search your library for a basic land card, put it onto the battlefield tapped, " +
                "then shuffle.",
        ),
        token("Powerstone", "{T}: Add {C}. This mana can't be spent to cast a nonartifact spell."),
        token("Gold", "Sacrifice this token: Add one mana of any color."),
        token(
            "Junk",
            "{T}, Sacrifice this token: Exile the top card of your library. You may play that card this turn. " +
                "Activate only as a sorcery.",
        ),
        Term(
            "Scry",
            "To scry a number, look at that many cards from the top of your library, then put any number of them on the " +
                "bottom and the rest on top in any order.",
            spotted = "scry|scries|scried",
            reminder =
                "$LOOK(?:\\. You may put (?:it|that card) on the bottom(?: of your library)?\\.|" +
                    ", then put any number of them on the bottom(?: of your library)? and the rest on top in any order\\.)",
        ),
        Term(
            "Surveil",
            "To surveil a number, look at that many cards from the top of your library, then put any number of them into " +
                "your graveyard and the rest on top in any order.",
            spotted = "surveil(?:s|led)?",
            reminder =
                "$LOOK(?:\\. You may put (?:it|that card) into your graveyard\\.|, then put any number of them into your " +
                    "graveyard and the rest on top(?: of your library)? in any order\\.)",
        ),
        Term(
            "Proliferate",
            "Choose any number of permanents and/or players, then give each another counter of each kind already there.",
            spotted = "proliferated?",
            reminder =
                "Choose any number of permanents and/or players, then give each another counter of each kind already there\\.",
        ),
        Term(
            "Mill",
            "To mill a number of cards, a player puts that many cards from the top of their library into their graveyard.",
            spotted = "mill(?:s|ed)?",
            reminder =
                "(?:(?:To mill a card, p|P)ut the top (?:card|\\w+ cards) of your library into your graveyard|" +
                    "(?:They|That player|You) puts? the top (?:card|\\w+ cards) of (?:their|your) library into " +
                    "(?:their|your) graveyard)\\.",
        ),
        Term(
            "Goad",
            "Until your next turn, a creature you goad attacks each combat if able and attacks a player other than you if able.",
            spotted = "goad(?:s|ed)?",
            reminder =
                "Until your next turn, (?:that creature|those creatures|it|they) attacks? each combat if able and attacks? " +
                    "a player other than you if able\\.",
        ),
        Term(
            "Fight",
            "When two creatures fight, each deals damage equal to its power to the other.",
            spotted = "fights?|fought",
            reminder = "Each deals damage equal to its power to the other\\.",
        ),
    )
}
private val sentenceWithReminder = Regex("""(.*) \(([^()]*)\)""")
private val bracket = Regex("""\([^()]*\)""")

/**
 * Explains the rules words in [text] that [known] leaves out, once each. A line whose brackets stay on the card is
 * skipped: they already explain its words, or change them.
 */
internal fun glossary(
    name: String,
    text: String,
    known: List<PlacedHelp>,
): List<PlacedHelp> {
    val lifted = known.mapNotNullTo(mutableSetOf()) { it.help.reminderAt }
    val explained = known.mapTo(mutableSetOf()) { it.help.keyword.lowercase() }
    val reminders = mutableListOf<PlacedHelp>()
    val lines = mutableListOf<Pair<Int, String>>()
    var start = 0
    for (line in text.lines()) {
        // A card named after a rules word does not use it.
        val rules = line.blank(bracket).blankName(name).blankName(name.substringBefore(','))
        val (sentence, reminder) = sentenceWithReminder.matchEntire(line)?.destructured?.toList() ?: listOf(line, "")
        val reminderAt = start + sentence.length
        val term = terms.takeIf { reminder.isNotEmpty() }?.find { it.isExplainedBy(reminder) && it.findIn(rules) != null }
        if (term != null && reminderAt !in lifted) {
            reminders += term.placed(reminderAt, reminder, reminderAt)
        }
        if ('(' !in sentence && (reminder.isEmpty() || term != null || reminderAt in lifted)) lines += start to rules
        start += line.length + 1
    }
    reminders.forEach { explained += it.help.keyword.lowercase() }
    return reminders +
        terms.filter { it.title.lowercase() !in explained }.mapNotNull { term ->
            lines.firstNotNullOfOrNull { (start, rules) -> term.findIn(rules)?.let { term.placed(start + it, term.description) } }
        }
}

private fun Term.placed(
    at: Int,
    description: String,
    reminderAt: Int? = null,
) = PlacedHelp(at, GreMechanicHelpDto(title, title, description, version = HELP_VERSION, reminderAt = reminderAt))

private fun String.blank(pattern: Regex) = replace(pattern) { " ".repeat(it.value.length) }

private fun String.blankName(name: String) = replace(name, "_".repeat(name.length))
