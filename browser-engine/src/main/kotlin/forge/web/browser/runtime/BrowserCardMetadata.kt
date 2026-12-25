package forge.web.browser.runtime

import forge.web.browser.cards.cardPresentation
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.encodeToJsonElement
import leyline.game.data.CardRepository

internal fun CardRepository.metadata(ids: String): String =
    buildJsonObject {
        ids.split(',').mapNotNull(String::toIntOrNull).distinct().forEach { id ->
            if (findByGrpId(id) == null) return@forEach
            val card = cardPresentation(id, includeAbilities = true)
            if (card.name == null) return@forEach
            put(id.toString(), Json.encodeToJsonElement(card))
        }
    }.toString()
