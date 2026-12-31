package forge.web.browser.cards.help

import forge.card.ICardFace

private val protectionColors = setOf("white", "blue", "black", "red", "green")
private val fixedKeywords =
    setOf(
        "Bargain", "Deathtouch", "Defender", "Double Strike", "First Strike", "Flash", "Flying",
        "Haste", "Hexproof", "Indestructible", "Lifelink", "Menace", "Reach", "Trample", "Vigilance",
    )

/** The keywords in the card's script that a card may print with or without their reminder. */
internal fun keywordHelp(
    face: ICardFace,
    text: String,
): List<Explanation> =
    face.keywords.flatMap { raw ->
        val key = raw.substringBefore(':')
        listOfNotNull(standaloneReminder(face, text, raw)) +
            when {
                raw in fixedKeywords -> listOfNotNull(fixedKeyword(raw))
                key == "Kicker" || key == "Ward" || key == "Warp" -> manaCostKeyword(face, key, raw)
                key.startsWith("Protection from ") -> listOfNotNull(colorProtection(key))
                else -> emptyList()
            }
    }

private fun fixedKeyword(raw: String): Explanation? {
    val help = forgeHelp(raw) ?: return null
    // Older printings list these on one line without reminders.
    return Explanation(help, { line ->
        val words = line.split(", ")
        words.any { it.equals(raw, ignoreCase = true) } &&
            words.all { word -> fixedKeywords.any { it.equals(word, ignoreCase = true) } }
    })
}

private fun manaCostKeyword(
    face: ICardFace,
    key: String,
    raw: String,
): List<Explanation> {
    val help = forgeHelp(raw) ?: return emptyList()
    // A further parameter is a restriction with wording of its own.
    if (raw.count { it == ':' } != 1 || help.cost?.matches(manaSymbols) != true) return emptyList()
    val declaration = "${help.title} ${help.cost}"

    fun explanation(
        description: String,
        onlyWithReminder: Boolean = false,
    ) = Explanation(help.copy(description = description), { it.equals(declaration, ignoreCase = true) }, onlyWithReminder)

    return when (key) {
        "Kicker" -> listOf(explanation("You may pay an additional ${help.cost} as you cast this spell."))
        "Warp" ->
            when {
                face.type.isCreature -> listOf(explanation(help.description))
                face.type.isEnchantment -> listOf(explanation(help.description.replace("this creature", "this enchantment")))
                else -> emptyList()
            }
        else -> {
            fun ward(subject: String) =
                "Whenever this $subject becomes the target of a spell or ability an opponent controls, " +
                    "counter it unless that player pays ${help.cost}."
            listOfNotNull(
                explanation(ward("permanent")),
                if (face.type.isCreature) explanation(ward("creature"), onlyWithReminder = true) else null,
            )
        }
    }
}

private fun colorProtection(keyword: String): Explanation? {
    val color = keyword.removePrefix("Protection from ").takeIf { it in protectionColors } ?: return null
    val description = "This creature can't be blocked, targeted, dealt damage, or enchanted by anything $color."
    return Explanation(GreMechanicHelpDto("Protection", keyword, description), { it.equals(keyword, ignoreCase = true) })
}
