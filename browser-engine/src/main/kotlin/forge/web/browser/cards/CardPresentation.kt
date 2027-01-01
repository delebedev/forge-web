package forge.web.browser.cards

import forge.web.browser.cards.help.GreMechanicHelpDto
import kotlinx.serialization.Serializable

@Serializable
data class GreCardMetaDto(
    val grpId: Int,
    val name: String? = null,
    val setCode: String? = null,
    val collectorNumber: String? = null,
    val rarity: String? = null,
    val titleId: Int? = null,
    val manaCost: String? = null,
    val power: String? = null,
    val toughness: String? = null,
    val loyalty: String? = null,
    val defense: String? = null,
    val faceLayout: String? = null,
    val types: String? = null,
    val subtypes: String? = null,
    val rulesText: String? = null,
    val imageUrl: String? = null,
    /** The Forge script that defines a token; the worker picks the token's picture by it. */
    val tokenScript: String? = null,
    /** Evergreen keywords the card is printed with, for display as marks. */
    val keywords: List<String> = emptyList(),
    val mechanicHelp: List<GreMechanicHelpDto> = emptyList(),
    val linkedFaceGrpIds: List<Int> = emptyList(),
    val abilities: Map<Int, GreAbilityMetaDto> = emptyMap(),
    /** Ordered loyalty abilities printed on this face. */
    val loyaltyAbilityGrpIds: List<Int> = emptyList(),
)

@Serializable
data class GreAbilityMetaDto(
    val text: String,
    val keyword: String? = null,
    val manaCost: String? = null,
    val modalChildGrpIds: List<Int> = emptyList(),
    val baseId: Int? = null,
    val tapsSource: Boolean = false,
    val otherActivationCost: String? = null,
    val loyaltyCost: String? = null,
    val roomName: String? = null,
    val keywordTitle: String? = null,
    val modeTitle: String? = null,
    val fabricateAmount: Int? = null,
)
