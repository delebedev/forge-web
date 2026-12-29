package forge.web.browser.cards

import forge.card.ICardFace
import forge.game.ability.AbilityFactory

private const val HELP_VERSION = 1
internal val manaSymbols = Regex("""(?:\{[0-9WUBRGCSPXYZ/]+\})+""")
private val goadParams = setOf("DB", "ValidTgts", "TgtPrompt")
private val giftParams = setOf("DB", "TokenScript", "TokenOwner", "LockTokenScript", "GiftDescription", "TokenTapped")
private val protectionColors = setOf("white", "blue", "black", "red", "green")
private val supportedKeywords =
    setOf(
        "Bargain", "Deathtouch", "Defender", "Double Strike", "First Strike", "Flash", "Flying",
        "Haste", "Hexproof", "Indestructible", "Kicker", "Lifelink", "Menace", "Reach",
        "Trample", "Vigilance", "Ward", "Warp",
    )
private val giftStart = "You may promise an opponent a gift as you cast this spell. If you do, "

private data class GiftToken(
    val label: String,
    val description: String,
    val artifactAbility: String? = null,
    val tapped: Boolean = false,
    val locked: Boolean = false,
)

private val fixedGiftTokens =
    mapOf(
        "u_1_1_fish" to GiftToken("a tapped Fish", "a tapped 1/1 blue Fish creature token", tapped = true, locked = true),
        "u_8_8_octopus" to GiftToken("an Octopus", "an 8/8 blue Octopus creature token", locked = true),
        "c_a_treasure_sac" to GiftToken("a Treasure", "a Treasure token", "{T}, Sacrifice this token: Add one mana of any color."),
        "c_a_food_sac" to GiftToken("a Food", "a Food token", "{2}, {T}, Sacrifice this token: You gain 3 life."),
    )

/**
 * Oracle locates an already understood explanation. It never decides whether an ability
 * exists or what a parenthetical means. Only a complete exact reminder can be lifted.
 */
internal fun printedFaceHelp(
    face: ICardFace,
    text: String,
): List<GreMechanicHelpDto> {
    val lines = text.lines()
    val offsets = lines.runningFold(0) { start, line -> start + line.length + 1 }
    val candidates = mutableListOf<Pair<Int, GreMechanicHelpDto>>()

    fun add(
        row: GreMechanicHelpDto,
        inlineOnly: Boolean = false,
        isDeclaration: (String) -> Boolean,
    ) {
        val suffix = " (${row.description})"
        for ((lineIndex, line) in lines.withIndex()) {
            val start = offsets[lineIndex]
            if (line.endsWith(suffix) && isDeclaration(line.removeSuffix(suffix))) {
                candidates.add(start to row.copy(version = HELP_VERSION, reminderAt = start + line.length - suffix.length))
            } else if (!inlineOnly && '(' !in line && isDeclaration(line)) {
                candidates.add(start to row.copy(version = HELP_VERSION))
            }
        }
    }

    for (raw in face.keywords) {
        val key = raw.substringBefore(':')
        standaloneReminder(face, text, raw)?.let { reminder ->
            add(reminder.help, inlineOnly = true) { it == reminder.declaration }
        }
        if (key !in supportedKeywords && !key.startsWith("Protection from ")) continue
        val row = forgeMechanicHelp(listOf(raw)).singleOrNull() ?: continue
        if ('%' in row.description || '<' in row.description) continue
        if ((key == "Kicker" || key == "Ward" || key == "Warp") &&
            (raw.count { it == ':' } != 1 || row.cost?.matches(manaSymbols) != true)
        ) {
            continue
        }
        val declaration = listOfNotNull(row.title, row.cost).joinToString(" ")
        val explanation =
            when {
                key == "Kicker" -> "You may pay an additional ${row.cost} as you cast this spell."
                key == "Warp" ->
                    when {
                        face.type.isCreature -> row.description
                        face.type.isEnchantment -> row.description.replace("this creature", "this enchantment")
                        else -> continue
                    }
                key == "Ward" ->
                    "Whenever this permanent becomes the target of a spell or ability an opponent controls, " +
                        "counter it unless that player pays ${row.cost}."
                key.startsWith("Protection from ") -> {
                    val color = key.removePrefix("Protection from ")
                    if (color !in protectionColors) continue
                    "This creature can't be blocked, targeted, dealt damage, or enchanted by anything $color."
                }
                else -> row.description
            }
        // Comma-separated evergreen declarations appear without reminders on older printings.
        add(row.copy(description = explanation)) { line ->
            line.equals(declaration, ignoreCase = true) ||
                (
                    row.cost == null &&
                        line.split(", ").all { word ->
                            supportedKeywords.any { it.equals(word, ignoreCase = true) }
                        } && line.split(", ").any { it.equals(declaration, ignoreCase = true) }
                )
        }
        if (key == "Ward" && face.type.isCreature) {
            add(row.copy(description = explanation.replace("this permanent", "this creature")), inlineOnly = true) { it == declaration }
        }
    }

    if (text.contains(" (") && (face.triggers.any() || "Gift" in face.keywords)) {
        val variables = face.variables.associate { it.key to it.value }
        for (raw in face.triggers) {
            val trigger = AbilityFactory.getMapParams(raw)
            val action = variables[trigger["Execute"]]?.let(AbilityFactory::getMapParams) ?: continue
            val declaration = trigger["TriggerDescription"] ?: continue
            if (action["DB"] != "Goad" || action["ValidTgts"] != "Creature.OppCtrl" || action.keys.any { it !in goadParams }) continue
            val explanation =
                "Until your next turn, that creature attacks each combat if able and attacks a player other than you if able."
            add(GreMechanicHelpDto("Goad", "Goad", explanation)) { it == declaration }
        }
        if ("Gift" in face.keywords) {
            val gift = variables["GiftAbility"]?.let(AbilityFactory::getMapParams)
            val spell = face.type.isInstant || face.type.isSorcery
            val token = fixedGiftTokens[gift?.get("TokenScript")]
            if (gift != null && token != null &&
                (token.artifactAbility == null || spell) &&
                gift["DB"] == "Token" && gift["TokenOwner"] == "Promised" &&
                gift["TokenTapped"] == (if (token.tapped) "True" else null) &&
                gift.keys.all { it in giftParams } &&
                gift["LockTokenScript"] == (if (token.locked) "True" else null) &&
                gift["GiftDescription"] == token.label
            ) {
                val declaration = "Gift ${token.label}"
                val effect =
                    if (spell) {
                        "they create ${token.description} before its other effects."
                    } else {
                        "when it enters, they create ${token.description}."
                    }
                val ability = token.artifactAbility?.let { " It's an artifact with \"$it\"" }.orEmpty()
                val explanation = giftStart + effect + ability
                add(GreMechanicHelpDto("Gift", declaration, explanation)) { it == declaration }
            }
        }
    }

    // One explanation per parameter set, but keep every unique removable occurrence.
    return candidates.sortedBy { it.first }.map { it.second }.distinct()
}
