package forge.web.browser.cards

import forge.card.ICardFace
import forge.game.ability.AbilityFactory
import forge.util.Lang

/**
 * Keywords whose reminder is the same on every card, and the declaration when the card prints it differently.
 * The wording comes from Forge, except where [printedWording] has the one cards print.
 */
private val fixedReminders =
    listOf(
        "Changeling", "Choose a Background", "Convoke", "Evolve", "Exalted", "Increment", "Infect", "Melee",
        "Paradigm", "Partner", "Prowess", "Rebound", "Skulk", "Soulbond", "Storied",
    ).associateWith { it } +
        mapOf(
            "For Mirrodin" to "For Mirrodin!",
            "Living Weapon" to "Living weapon",
            "Start your engines" to "Start your engines!",
        )
private val printedWording =
    mapOf(
        "Convoke" to
            "Your creatures can help cast this spell. Each creature you tap while casting this spell pays for {1} " +
            "or one mana of that creature's color.",
        "Increment" to
            "Whenever you cast a spell, if the amount of mana you spent is greater than this creature's power or toughness, " +
            "put a +1/+1 counter on this creature.",
        "Overload" to
            "You may cast this spell for its overload cost. If you do, change \"target\" in its text to \"each.\"",
    )
private val manaCostReminders =
    setOf("Cumulative upkeep", "Cycling", "Encore", "Equip", "Flashback", "Offspring", "Overload", "Reconfigure", "TypeCycling")
private val basicLandTypes = setOf("Plains", "Island", "Swamp", "Mountain", "Forest")
private val sacrificeCost = Regex("""Sac<(\d+)/(\w+)>""")
private val lifeCost = Regex("""PayLife<(\d+)>""")

internal data class StandaloneReminder(
    /** The printed line without its reminder. */
    val declaration: String,
    val help: GreMechanicHelpDto,
)

/**
 * The reminder a card prints after [raw], one rule per wording family. Null when the reminder names something its
 * declaration leaves out, such as the mana paid to foretell, or when the parameters are not understood.
 */
internal fun standaloneReminder(
    face: ICardFace,
    text: String,
    raw: String,
): StandaloneReminder? {
    val key = raw.substringBefore(':')
    val parameter = raw.substringAfter(':', "")

    fun reminder(
        title: String,
        description: String,
        cost: String? = null,
        declaration: String = listOfNotNull(title, cost).joinToString(" "),
    ) = StandaloneReminder(declaration, GreMechanicHelpDto(key, title, description, cost))

    fixedReminders[raw]?.let { title ->
        return reminder(title, printedWording[raw] ?: forgeHelp(raw)?.description ?: return null)
    }
    return when (key) {
        "Lifelink" -> reminder(key, "Damage dealt by this creature also causes you to gain that much life.")
        "Station" -> reminder(key, stationReminder(face, text) ?: return null)
        "Partner with" -> {
            val (name, shortName) = parameter.split(':').let { it.first() to it.last() }
            if (!name.startsWith(shortName)) return null
            reminder(
                "$key $name",
                "When this creature enters, target player may put $shortName into their hand from their library, then shuffle.",
            )
        }
        "Dredge", "Fading", "Hideaway", "Saddle", "Vanishing" -> {
            val amount = parameter.toIntOrNull()?.takeIf { it in 2..10 } ?: return null
            reminder("$key $amount", amountReminder(key, amount, printedSubject(face)) ?: return null)
        }
        "Buyback" -> {
            val (count, type) = sacrificeCost.matchEntire(parameter)?.destructured ?: return null
            if (type != "Land" && type !in basicLandTypes) return null
            val noun = if (type == "Land") "land" else type
            val payment = "acrifice " + if (count == "1") Lang.nounWithAmount(1, noun) else Lang.nounWithNumeral(count, noun)
            reminder(
                "$key—S$payment",
                "You may s$payment in addition to any other costs as you cast this spell. " +
                    "If you do, put this card into your hand as it resolves.",
                declaration = "$key—S$payment.",
            )
        }
        in manaCostReminders -> {
            val life = lifeCost.matchEntire(parameter.substringBefore(':'))?.groupValues?.get(1)
            val row = forgeHelp(raw) ?: return null
            if (key == "Cumulative upkeep" && life != null) {
                val title = "$key—Pay $life life"
                return reminder(title, row.description, declaration = "$title.")
            }
            val typed = key == "TypeCycling"
            if (typed && parameter.substringBefore(':') !in basicLandTypes) return null
            // A further parameter is a restriction with wording of its own ("Equip worthy").
            if (parameter.count { it == ':' } != (if (typed) 1 else 0)) return null
            val cost = row.cost?.takeIf { it.matches(manaSymbols) } ?: return null
            val description = printedWording[key] ?: row.description
            val leadingCost =
                when (key) {
                    "Cycling", "TypeCycling", "Encore" -> "$cost, "
                    "Equip", "Reconfigure" -> "$cost: "
                    else -> ""
                }
            reminder(row.title, leadingCost + description, cost)
        }
        else -> null
    }
}

private fun forgeHelp(raw: String) = forgeMechanicHelp(listOf(raw)).singleOrNull()?.takeUnless { '%' in it.description }

private fun printedSubject(face: ICardFace): String? =
    when {
        face.type.isCreature -> "creature"
        face.type.isEnchantment && !face.type.isAura -> "enchantment"
        face.type.isArtifact -> "artifact"
        else -> null
    }

private fun amountReminder(
    key: String,
    amount: Int,
    subject: String?,
): String? {
    val number = Lang.getNumeral(amount)
    return when (key) {
        "Dredge" ->
            "If you would draw a card, you may mill $number cards instead. If you do, return this card from your graveyard to your hand."
        "Saddle" ->
            "Tap any number of other creatures you control with total power $amount or more: " +
                "This Mount becomes saddled until end of turn. Saddle only as a sorcery."
        "Hideaway" ->
            subject?.let {
                "When this $it enters, look at the top $number cards of your library, exile one face down, " +
                    "then put the rest on the bottom in a random order."
            }
        else -> {
            val counter = if (key == "Fading") "fade" else "time"
            val end = if (key == "Fading") "If you can't, sacrifice it." else "When the last is removed, sacrifice it."
            subject?.let {
                "This $it enters with $number $counter counters on it. " +
                    "At the beginning of your upkeep, remove a $counter counter from it. $end"
            }
        }
    }
}

/** The level that makes a Spacecraft a creature leaves the reminder only when the card also prints that level. */
private fun stationReminder(
    face: ICardFace,
    text: String,
): String? {
    val subject = listOf("Spacecraft", "Planet").singleOrNull { face.type.hasSubtype(it) } ?: return null
    val base = "Tap another creature you control: Put charge counters equal to its power on this $subject. Station only as a sorcery."
    val level =
        face.staticAbilities
            .map(AbilityFactory::getMapParams)
            .singleOrNull { "Station" in it && it["AddType"] == "Creature" }
            ?.get("Station") ?: return base
    return "$base It's an artifact creature at $level+.".takeIf { "STATION $level+" in text.lines() }
}
