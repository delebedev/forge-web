package forge.web.browser.cards

import forge.StaticData
import forge.game.keyword.Keyword
import forge.util.lang.LangEnglish
import forge.web.browser.cards.help.cardHelp
import leyline.game.data.BasicLandAbilities
import leyline.game.data.CardData
import leyline.game.data.CardRepository
import leyline.game.data.EvergreenKeywords
import leyline.game.data.ForgeCardRepository
import wotc.mtgo.gre.external.messaging.Messages.CardType
import wotc.mtgo.gre.external.messaging.Messages.ManaColor
import wotc.mtgo.gre.external.messaging.Messages.SubType
import wotc.mtgo.gre.external.messaging.Messages.SuperType

fun CardRepository.cardPresentation(
    grpId: Int,
    includeAbilities: Boolean = false,
): GreCardMetaDto {
    val data = findByGrpId(grpId)
    val name = findNameByGrpId(grpId)
    // The script defines the token. Its name does not: several tokens, or a token and a card, can share one.
    val tokenScript = findTokenScript(grpId)
    // Catalog identities represent definitions, so use Forge's preferred printing for display.
    val printing =
        if (this is ForgeCardRepository && tokenScript == null) {
            name?.let { StaticData.instance().commonCards.getCard(it) ?: StaticData.instance().variantCards.getCard(it) }
        } else {
            null
        }
    val rules =
        if (this is ForgeCardRepository) {
            if (tokenScript != null) {
                StaticData.instance().allTokens.getTokenRules(tokenScript)
            } else {
                printing?.rules
            }
        } else {
            null
        }
    val namedFace = if (tokenScript != null) rules?.mainPart else rules?.allFaces?.firstOrNull { it.name == name }
    val face = namedFace ?: rules?.mainPart
    val rulesText = face?.oracleText?.replace("\\n", "\n")?.replace("\r\n", "\n")?.replace('\r', '\n')?.trim()?.takeIf { it.isNotBlank() }
    val abilities = if (includeAbilities) abilityMetadata(grpId, data, name) else emptyMap()
    return GreCardMetaDto(
        grpId = grpId,
        name = name,
        setCode = printing?.edition,
        rarity = printing?.rarity?.name,
        titleId = data?.titleId,
        manaCost = if (face != null) face.manaCost.takeUnless { it.isNoCost }?.toString() else data?.manaCost?.toDisplayManaCost(),
        power = data?.power?.takeIf { it.isNotBlank() },
        toughness = data?.toughness?.takeIf { it.isNotBlank() },
        loyalty = face?.initialLoyalty?.takeIf { it.isNotBlank() },
        defense = face?.defense?.takeIf { it.isNotBlank() },
        faceLayout = rules?.splitType?.name?.takeUnless { it == "None" },
        types = data?.typeLine(),
        subtypes = data?.subtypeNames?.joinToString(" ")?.takeIf { it.isNotBlank() } ?: data?.subtypeLine(),
        rulesText = rulesText,
        tokenScript = tokenScript,
        keywords = data?.keywordNames?.takeIf { it.isNotEmpty() } ?: data?.let(EvergreenKeywords::of).orEmpty(),
        mechanicHelp = if (namedFace != null && rulesText != null) cardHelp(namedFace, rulesText) else emptyList(),
        linkedFaceGrpIds = data?.linkedFaceGrpIds.orEmpty(),
        abilities = abilities,
        loyaltyAbilityGrpIds =
            if (abilities.isEmpty()) {
                emptyList()
            } else {
                data?.abilityIds.orEmpty()
                    .mapNotNull { (id, _) -> id.takeIf { abilities[it]?.loyaltyCost != null } }
                    .distinct()
            },
    )
}

private fun CardRepository.abilityMetadata(
    cardGrpId: Int,
    data: CardData?,
    cardName: String?,
): Map<Int, GreAbilityMetaDto> {
    val modal = lookupModalOptions(cardGrpId)
    return data
        ?.abilityIds
        ?.map { it.first }
        .orEmpty()
        .plus(data?.hiddenAbilityIds?.map { it.first }.orEmpty())
        .plus(modal?.childGrpIds.orEmpty())
        .plus(data?.grantedKeywordAbilityIds?.values.orEmpty())
        .distinct()
        .mapNotNull { abilityGrpId ->
            // Intrinsic basic land abilities have an ID but no script row.
            if (BasicLandAbilities.isTypeDerivedGrpId(abilityGrpId)) {
                return@mapNotNull abilityGrpId to GreAbilityMetaDto(text = "", tapsSource = true)
            }
            findAbilityLocalization(abilityGrpId)?.let { localization ->
                val manaCost = localization.manaCost.toDisplayManaCost()
                abilityGrpId to
                    GreAbilityMetaDto(
                        text = localization.text.toDisplayAbilityText(cardName.orEmpty(), manaCost),
                        keyword = localization.keyword,
                        tapsSource = localization.tapsSource,
                        // A granted ability belongs to its recipient, not the card carrying this metadata.
                        otherActivationCost = localization.otherActivationCost?.toDisplayAbilityText("this permanent", null),
                        loyaltyCost = localization.loyaltyCost,
                        roomName = localization.roomName,
                        keywordTitle = localization.keywordTitle,
                        modeTitle = localization.modeTitle,
                        fabricateAmount = localization.declaration?.let(::fabricateAmount),
                        baseId = findAbilityInfo(abilityGrpId)?.baseId?.takeIf { it > 0 },
                        manaCost = manaCost,
                        modalChildGrpIds = modal?.takeIf { it.parentGrpId == abilityGrpId }?.childGrpIds.orEmpty(),
                    )
            }
        }.toMap()
}

/** Resolve only Fabricate declarations; other keywords can use symbolic amounts. */
private fun fabricateAmount(declaration: String): Int? {
    if (Keyword.smartValueOf(declaration.substringBefore(':')) != Keyword.FABRICATE) return null
    return Keyword.getInstance(declaration).amount.takeIf { it > 0 }
}

private val ABILITY_LANGUAGE = LangEnglish()
private val ABILITY_FORMATTING_TAG = Regex("</?[A-Za-z][^>]*>")
private val ABILITY_MANA_TOKEN = Regex("""\{(o[^{}]+)}""")
private val ABILITY_WHITESPACE = Regex("\\s+")

private fun String.toDisplayAbilityText(
    cardName: String,
    manaCost: String?,
): String =
    replace(ABILITY_FORMATTING_TAG, "")
        .replace(ABILITY_MANA_TOKEN) { match ->
            match.groupValues[1]
                .removePrefix("o")
                .split('o')
                .joinToString("") { component ->
                    val token = component.removeSurrounding("(", ")")
                    "{${if (token == "Si") "S" else token}}"
                }
        }
        .replace("CARDNAME", cardName)
        .replace("NICKNAME", ABILITY_LANGUAGE.getNickName(cardName))
        .replace("{Cost}", manaCost.orEmpty())
        .replace("\\n", "\n")
        .lineSequence()
        .joinToString("\n") { it.replace(ABILITY_WHITESPACE, " ").trim() }
        .trim()

private fun CardData.typeLine(): String? =
    (
        supertypes.mapNotNull { SuperType.forNumber(it)?.displayName() } +
            typeNames.filter { it.isNotBlank() }.ifEmpty { types.mapNotNull { CardType.forNumber(it)?.displayName() } }
    ).distinct().joinToString(" ").takeIf { it.isNotBlank() }

private fun CardData.subtypeLine(): String? =
    subtypes
        .mapNotNull { SubType.forNumber(it)?.displayName() }
        .joinToString(" ")
        .takeIf { it.isNotBlank() }

private fun List<Pair<ManaColor, Int>>.toDisplayManaCost(): String? =
    flatMap { (color, count) -> color.toManaSymbols(count) }.joinToString("").takeIf { it.isNotBlank() }

private fun ManaColor.toManaSymbols(count: Int): List<String> =
    when (this) {
        ManaColor.Generic -> listOf("{$count}")
        ManaColor.White_afc9 -> List(count) { "{W}" }
        ManaColor.Blue_afc9 -> List(count) { "{U}" }
        ManaColor.Black_afc9 -> List(count) { "{B}" }
        ManaColor.Red_afc9 -> List(count) { "{R}" }
        ManaColor.Green_afc9 -> List(count) { "{G}" }
        ManaColor.X -> List(count) { "{X}" }
        ManaColor.Colorless_afc9 -> List(count) { "{C}" }
        ManaColor.Snow_afc9 -> List(count) { "{S}" }
        ManaColor.TwoGeneric -> List(count) { "{2}" }
        ManaColor.None_afc9,
        ManaColor.Phyrexian_afc9,
        ManaColor.Y,
        ManaColor.AnyColor,
        ManaColor.UNRECOGNIZED,
        -> emptyList()
    }

private fun Enum<*>.displayName(): String? =
    name
        .takeUnless { it == "UNRECOGNIZED" || it.startsWith("None_") }
        ?.replace(Regex("_[a-z0-9]+$"), "")
