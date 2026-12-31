package forge.web.browser.cards.help

import forge.card.ICardFace
import forge.game.ability.AbilityFactory

private val goadParams = setOf("DB", "ValidTgts", "TgtPrompt")
private val giftParams = setOf("DB", "TokenScript", "TokenOwner", "LockTokenScript", "GiftDescription", "TokenTapped")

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

/** Goad and Gift, which mean what the script's effect does rather than what a keyword line says. */
internal fun actionHelp(
    face: ICardFace,
    text: String,
): List<Explanation> {
    if (" (" !in text) return emptyList()
    val variables = face.variables.associate { it.key to it.value }
    return goadHelp(face, variables) + listOfNotNull(if ("Gift" in face.keywords) giftHelp(face, variables) else null)
}

private fun goadHelp(
    face: ICardFace,
    variables: Map<String, String>,
): List<Explanation> =
    face.triggers.mapNotNull { raw ->
        val trigger = AbilityFactory.getMapParams(raw)
        val action = variables[trigger["Execute"]]?.let(AbilityFactory::getMapParams) ?: return@mapNotNull null
        val declaration = trigger["TriggerDescription"] ?: return@mapNotNull null
        if (action["DB"] != "Goad" || action["ValidTgts"] != "Creature.OppCtrl" || action.keys.any { it !in goadParams }) {
            return@mapNotNull null
        }
        val description = "Until your next turn, that creature attacks each combat if able and attacks a player other than you if able."
        Explanation(GreMechanicHelpDto("Goad", "Goad", description), { it == declaration })
    }

private fun giftHelp(
    face: ICardFace,
    variables: Map<String, String>,
): Explanation? {
    val gift = variables["GiftAbility"]?.let(AbilityFactory::getMapParams) ?: return null
    val token = fixedGiftTokens[gift["TokenScript"]] ?: return null
    val spell = face.type.isInstant || face.type.isSorcery
    val understood =
        (token.artifactAbility == null || spell) &&
            gift["DB"] == "Token" && gift["TokenOwner"] == "Promised" &&
            gift["TokenTapped"] == (if (token.tapped) "True" else null) &&
            gift.keys.all { it in giftParams } &&
            gift["LockTokenScript"] == (if (token.locked) "True" else null) &&
            gift["GiftDescription"] == token.label
    if (!understood) return null
    val declaration = "Gift ${token.label}"
    val effect =
        if (spell) {
            "they create ${token.description} before its other effects."
        } else {
            "when it enters, they create ${token.description}."
        }
    val ability = token.artifactAbility?.let { " It's an artifact with \"$it\"" }.orEmpty()
    val description = "You may promise an opponent a gift as you cast this spell. If you do, $effect$ability"
    return Explanation(GreMechanicHelpDto("Gift", declaration, description), { it == declaration })
}
