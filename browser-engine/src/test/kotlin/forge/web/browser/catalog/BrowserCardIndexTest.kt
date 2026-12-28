package forge.web.browser.catalog

import forge.web.browser.cards.cardPresentation
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import leyline.bridge.bootstrap.GameBootstrap
import leyline.game.data.ForgeCardRepository
import org.junit.jupiter.api.io.TempDir
import java.io.File
import kotlin.test.BeforeTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertTrue

class BrowserCardIndexTest {
    @BeforeTest
    fun initializeCards() {
        GameBootstrap.initializeCardDatabase(quiet = true, lazyCards = true)
    }

    @Test
    fun `projects named cards with faces, search names, commander eligibility and limited sets`() {
        val cards = ForgeCardRepository.open()
        val names = listOf("Delver of Secrets", "Dead // Gone", "Isamaru, Hound of Konda", "Lightning Bolt")
        val ids = names.map { assertNotNull(cards.findGrpIdByName(it)) }
        val index = Json.parseToJsonElement(BrowserCardIndex.write(cards, "catalog", ids)).jsonObject
        val byName = index.getValue("cards").jsonArray.associateBy { it.jsonObject.getValue("name").jsonPrimitive.content }
        assertEquals(names.sorted(), byName.keys.sorted())

        val bolt = byName.getValue("Lightning Bolt").jsonObject
        val shared = cards.cardPresentation(ids[3])
        assertEquals(shared.grpId.toString(), bolt.getValue("grpId").jsonPrimitive.content)
        assertEquals(shared.rulesText, bolt.getValue("rulesText").jsonPrimitive.content)
        assertFalse("abilities" in bolt || "mechanicHelp" in bolt || "canBeCommander" in bolt || "power" in bolt)

        val delver = byName.getValue("Delver of Secrets").jsonObject
        assertEquals(listOf("Insectile Aberration"), delver.strings("linkedFaces", "name"))
        val reverse = delver.getValue("linkedFaces").jsonArray.single().jsonObject
        assertEquals(listOf("Flying"), reverse.strings("mechanicHelp", "keyword"))
        assertFalse("abilities" in reverse || "keywords" in reverse)
        assertEquals(
            listOf("Insectile Aberration", "Delver of Secrets // Insectile Aberration"),
            delver.getValue("searchNames").jsonArray.map { it.jsonPrimitive.content },
        )
        assertEquals(listOf("Dead", "Gone"), byName.getValue("Dead // Gone").jsonObject.strings("linkedFaces", "name"))
        assertTrue(byName.getValue("Isamaru, Hound of Konda").jsonObject.getValue("canBeCommander").jsonPrimitive.content.toBoolean())

        val sets = index.getValue("sets").jsonArray.map { it.jsonObject }
        assertTrue(sets.any { it.getValue("code").jsonPrimitive.content == "FDN" })
        assertTrue(sets.all { "description" in it && "archetypes" in it })
    }

    @Test
    fun `each published guide is valid for the edition named by its file`() {
        val guides = BrowserCardIndex.readGuides(File(System.getProperty("forge.web.draftGuides")))
        val sets = BrowserCardIndex.limitedSets(guides)
        assertEquals(guides.keys, sets.filter { it.archetypes != null }.map { it.code }.toSet())
    }

    @Test
    fun `adding a file discovers a guide and a malformed guide identifies its file`(
        @TempDir directory: File,
    ) {
        val source = File(System.getProperty("forge.web.draftGuides"), "NEO.json")
        source.copyTo(directory.resolve("NEO.json"))
        assertEquals(setOf("NEO"), BrowserCardIndex.readGuides(directory).keys)
        directory.resolve("RAV.json").writeText("{}")
        val error = assertFailsWith<IllegalArgumentException> { BrowserCardIndex.readGuides(directory) }
        assertTrue(error.message.orEmpty().contains("RAV.json"))
    }

    @Test
    fun `guide signposts must belong to their set and color groups must be distinct`() {
        val theme = BrowserCardIndex.Archetype("UB", "Ninjas", "Get through with a flier.", listOf("Silver-Fur Master"))
        val guide = BrowserCardIndex.Guide("Neon streets", listOf("Ninjutsu"), listOf(theme))
        val sets = BrowserCardIndex.limitedSets(mapOf("NEO" to guide))
        assertEquals(listOf(theme), sets.single { it.code == "NEO" }.archetypes)
        assertTrue(sets.single { it.code == "MIR" }.highlights.isNotEmpty())
        assertFailsWith<IllegalArgumentException> { BrowserCardIndex.limitedSets(mapOf("MIR" to guide)) }
        assertFailsWith<IllegalArgumentException> {
            BrowserCardIndex.limitedSets(mapOf("NEO" to guide.copy(archetypes = listOf(theme, theme.copy(pair = "BU")))))
        }
    }

    private fun JsonObject.strings(
        array: String,
        field: String,
    ) = getValue(array).jsonArray.map { it.jsonObject.getValue(field).jsonPrimitive.content }
}
