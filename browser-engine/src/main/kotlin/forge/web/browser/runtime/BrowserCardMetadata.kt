package forge.web.browser.runtime

import forge.web.browser.cards.PrintingCatalog
import forge.web.browser.cards.cardPresentation
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.encodeToJsonElement
import leyline.game.data.CardRepository

internal fun CardRepository.metadata(
    ids: String,
    printings: PrintingCatalog? = null,
): String =
    buildJsonObject {
        ids.split(',').mapNotNull(String::toIntOrNull).distinct().forEach { id ->
            if (findByGrpId(id) == null) return@forEach
            val card = cardPresentation(id, includeAbilities = true)
            if (card.name == null) return@forEach
            val printing = printings?.get(id)
            val shown = if (printing == null) card else card.copy(setCode = printing.setCode, collectorNumber = printing.collectorNumber)
            put(id.toString(), Json.encodeToJsonElement(shown))
        }
    }.toString()
