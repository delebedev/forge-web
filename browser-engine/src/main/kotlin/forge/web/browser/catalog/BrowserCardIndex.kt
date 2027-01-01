package forge.web.browser.catalog

import forge.localinstance.properties.ForgeConstants
import forge.model.FModel
import forge.web.browser.cards.GreCardMetaDto
import forge.web.browser.cards.cardPresentation
import forge.web.browser.cards.forgeCanBeCommander
import forge.web.browser.cards.forgeHasCompanion
import forge.web.browser.limited.BrowserLimited
import forge.web.browser.runtime.BrowserRuntime
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.encodeToJsonElement
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put
import leyline.game.data.CardRepository
import java.io.File
import java.nio.file.Files
import java.text.SimpleDateFormat
import java.util.zip.GZIPOutputStream

/**
 * Generates the static card index the product UI searches and displays outside gameplay.
 * Cards are identified by name. Each card's `grpId` belongs to this catalog build only.
 */
object BrowserCardIndex {
    private val json = Json { explicitNulls = false }

    /** The product's limited set shape; absent descriptive fields are explicit nulls. */
    @Serializable
    internal data class LimitedSet(
        val code: String,
        val name: String,
        val type: String,
        val cardCount: Int?,
        val date: String,
        val packSize: Int,
        val highlights: List<String>,
        val description: String? = null,
        val mechanics: List<String>? = null,
        val archetypes: List<Archetype>? = null,
    )

    @Serializable
    internal data class Archetype(val pair: String, val name: String, val strategy: String, val signposts: List<String>)

    @Serializable
    internal data class Guide(
        val description: String,
        val mechanics: List<String>,
        val archetypes: List<Archetype>,
    )

    @JvmStatic
    fun main(args: Array<String>) {
        val directory = File(args.firstOrNull() ?: "client/public/browser-engine/catalog")
        val root = Files.createTempDirectory("browser-card-index-").toFile()
        try {
            val version = BrowserRuntime.initialize(File(directory, "catalog.zip").absolutePath, root.path)
            check(version.isNotEmpty()) { "Catalog initialization failed" }
            val output = File(directory, "card-index.json.gz")
            val guides = readGuides(File(args[1]))
            val text = write(BrowserRuntime.repository(), version, guides = guides)
            GZIPOutputStream(output.outputStream()).use { it.write(text.toByteArray()) }
            println("card-index.json.gz ${text.length} bytes, ${output.length()} gzipped")
        } finally {
            root.deleteRecursively()
        }
    }

    internal fun readGuides(directory: File): Map<String, Guide> {
        val files = requireNotNull(directory.listFiles()) { "Cannot read draft guides in $directory" }
        val guides = files.filter { it.extension.equals("json", ignoreCase = true) }.sortedBy { it.name }
        require(guides.isNotEmpty()) { "No draft guides in $directory" }
        return guides.associate { file ->
            val code = file.nameWithoutExtension
            require(file.name == "${code.uppercase()}.json") { "Expected ${code.uppercase()}.json, found ${file.name}" }
            try {
                code to json.decodeFromString<Guide>(file.readText())
            } catch (e: IllegalArgumentException) {
                throw IllegalArgumentException("${file.name}: ${e.message}", e)
            }
        }
    }

    internal fun write(
        cards: CardRepository,
        catalogVersion: String,
        grpIds: List<Int> = cards.findAllGrpIds(),
        guides: Map<String, Guide> = emptyMap(),
    ): String {
        val rows = mutableListOf<Pair<String, List<String>>>()
        return buildJsonObject {
            put("catalogVersion", catalogVersion)
            put("sets", Json { encodeDefaults = true }.encodeToJsonElement(limitedSets(guides)))
            put(
                "cards",
                buildJsonArray {
                    for (grpId in grpIds.sorted()) {
                        val card = cards.cardPresentation(grpId)
                        val name = card.name ?: continue
                        if (card.types?.split(' ')?.contains("Scheme") == true) continue
                        val faces =
                            card.linkedFaceGrpIds
                                .map { cards.cardPresentation(it) }
                                .filter { face -> face.name != null && face.name != name && "//" !in face.name!! }
                        rows += name to faces.map { it.name!! }
                        add(
                            buildJsonObject {
                                json.encodeToJsonElement(card.compact()).jsonObject.forEach { (key, value) -> put(key, value) }
                                if (faces.isNotEmpty()) put("linkedFaces", json.encodeToJsonElement(faces.map { it.compact() }))
                                val aliases = cards.findNamesByGrpId(grpId) - name
                                if (aliases.isNotEmpty()) put("searchNames", json.encodeToJsonElement(aliases))
                                if (forgeCanBeCommander(name)) put("canBeCommander", JsonPrimitive(true))
                                if (forgeHasCompanion(name)) put("hasCompanion", JsonPrimitive(true))
                            },
                        )
                    }
                },
            )
            json.encodeToJsonElement(CommanderColors.of(rows)).jsonObject.forEach { (key, value) -> put(key, value) }
        }.toString()
    }

    internal fun limitedSets(guides: Map<String, Guide> = emptyMap()): List<LimitedSet> {
        val db = FModel.getMagicDb()
        val date = SimpleDateFormat("yyyy-MM-dd")
        val sets =
            db.editions.filter { BrowserLimited.isSupported(it.code) }
                .map {
                    val names = it.allCardsInSet.map { card -> card.name() }.toSet()
                    val guide = guides[it.code]
                    if (guide != null) validateGuide(it.code, guide, names)
                    LimitedSet(
                        it.code, it.name, it.type.toString(), names.size,
                        date.format(it.date), db.boosters.get(it.code).numberOfCardsExpected,
                        highlights(it.code, names),
                        guide?.description, guide?.mechanics, guide?.archetypes,
                    )
                }.sortedWith(compareByDescending<LimitedSet> { it.date }.thenBy { it.name })
        val unknown = guides.keys - sets.map { it.code }.toSet()
        require(unknown.isEmpty()) { "Guides without ranked boosters: $unknown" }
        return sets
    }

    /** Prefer commons and uncommons a player can reasonably expect to see. */
    private fun highlights(
        code: String,
        names: Set<String>,
    ): List<String> =
        File(ForgeConstants.DRAFT_RANKINGS_FOLDER, "${code.lowercase()}.rnk").useLines { lines ->
            lines.map { it.split('|') }
                .filter { it.size == 4 && it[2] in listOf("C", "U") && it[1] in names }
                .map { it[1] }.distinct().take(5).toList()
        }

    private fun validateGuide(
        code: String,
        guide: Guide,
        names: Set<String>,
    ) {
        require(guide.description.isNotBlank() && guide.mechanics.isNotEmpty() && guide.archetypes.isNotEmpty()) { code }
        val seen = mutableSetOf<Set<Char>>()
        for (theme in guide.archetypes) {
            val colors = theme.pair.toSet()
            require(colors.size in 2..3 && colors.size == theme.pair.length && colors.all { it in "WUBRG" } && seen.add(colors)) {
                "Invalid or repeated colors in $code: ${theme.pair}"
            }
            require(theme.name.isNotBlank() && theme.strategy.isNotBlank() && theme.signposts.isNotEmpty()) { code }
            for (name in theme.signposts) require(name in names) { "Unknown signpost in $code: $name" }
        }
    }

    /** Keep printed reading data, but not gameplay fields or ability definitions. */
    private fun GreCardMetaDto.compact() =
        copy(titleId = null, keywords = emptyList(), linkedFaceGrpIds = emptyList(), abilities = emptyMap())
}
