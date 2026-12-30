package forge.web.browser.catalog

import forge.web.browser.cards.cardPresentation
import forge.web.browser.cards.validateWebDecklist
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.int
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
    fun `every Constructed challenge deck resolves and is legal in the browser catalog`() {
        val directory = File(System.getProperty("forge.web.test.root"), "content/decks/constructed")
        val lists = directory.listFiles { file -> file.extension == "txt" }.orEmpty()
        assertTrue(lists.isNotEmpty())
        val cards = ForgeCardRepository.open()
        for (list in lists) {
            val deck = cards.validateWebDecklist(list.readText(), "constructed")
            assertEquals(60, deck.mainDeck.sumOf { it.quantity }, list.name)
            assertTrue(deck.sideboard.isEmpty() && deck.companions.isEmpty(), list.name)
        }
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
    fun `exports the colors Forge gives a card, its faces and what a commander allows`() {
        val cards = ForgeCardRepository.open()
        // Identity, then colors by face, before abilities such as Devoid: a base-32 digit of W 1, U 2, B 4, R 8, G 16.
        val expected =
            mapOf(
                "Ajani, Nacatl Pariah" to ("9" to "19"),
                "Clara Oswald" to ("0" to "0"),
                "Fathom Feeder" to ("6" to "6"),
                "Kozilek, Butcher of Truth" to ("0" to "0"),
                "Pact of Negation" to ("2" to "2"),
                "Plains" to ("1" to "0"),
                "Sol Ring" to ("0" to "0"),
                "Shivan Dragon" to ("8" to "8"),
                "Shock" to ("8" to "8"),
                "Thrasios, Triton Hero" to ("i" to "i"),
                "Tolabow, Loch Rascal" to ("2" to "2"),
                "Transguild Courier" to ("v" to "0"),
                "Tymna the Weaver" to ("5" to "5"),
                "Westvale Abbey" to ("4" to "04"),
            )
        val ids = expected.keys.map { assertNotNull(cards.findGrpIdByName(it), it) }
        val index = Json.parseToJsonElement(BrowserCardIndex.write(cards, "catalog", ids)).jsonObject
        val names = index.getValue("cards").jsonArray.map { it.jsonObject.getValue("name").jsonPrimitive.content }
        assertEquals(names.joinToString("") { expected.getValue(it).first }, index.getValue("colorIdentity").jsonPrimitive.content)
        assertEquals(names.joinToString("") { expected.getValue(it).second }, index.getValue("faceColors").jsonPrimitive.content)
        // A colorless commander takes a basic land. Tolabow takes any, and instants of a color the player chooses.
        // A Partner's possible partners are not cards for its deck.
        val offIdentity =
            index.getValue("offIdentity").jsonObject.entries.associate { (row, steps) ->
                names[row.toInt()] to steps.jsonArray.map { it.jsonPrimitive.int }.runningReduce(Int::plus).map(names::get)
            }
        val kozilek = "Kozilek, Butcher of Truth" to listOf("Plains")
        assertEquals(mapOf(kozilek, "Tolabow, Loch Rascal" to listOf("Plains", "Shock")), offIdentity)
        assertEquals(listOf("Clara Oswald"), index.getValue("openIdentity").jsonArray.map { names[it.jsonPrimitive.int] })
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
