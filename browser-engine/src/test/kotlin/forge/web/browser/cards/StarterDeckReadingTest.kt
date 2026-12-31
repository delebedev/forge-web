package forge.web.browser.cards

import forge.deck.DeckSection
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import leyline.bridge.bootstrap.GameBootstrap
import leyline.game.data.ForgeCardRepository
import java.nio.file.Files
import java.nio.file.Path
import kotlin.test.BeforeTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertTrue

class StarterDeckReadingTest {
    private val root = Path.of(checkNotNull(System.getProperty("forge.web.test.root")))

    /** A declaration, then nothing but its reminder. Sentences, land mana and emblems have context of their own. */
    private val standalone = Regex("""^(?!\[)([^(]*[^(.:\s]|(?:Buyback|Cumulative upkeep)—[^(]*\.) \((.*)\)$""")

    @BeforeTest
    fun initializeCards() {
        GameBootstrap.initializeCardDatabase(quiet = true, lazyCards = true)
    }

    private fun starterFaces(): List<GreCardMetaDto> {
        val cards = ForgeCardRepository.open()
        val decks =
            Files.newDirectoryStream(root.resolve("content/decks/commander"), "*.txt").use { it.toList() }
        assertEquals(9, decks.size)
        return decks
            .flatMap { path ->
                val deck = BrowserDecks.validate(Files.readString(path), commander = true)
                listOf(DeckSection.Commander, DeckSection.Main).flatMap { deck.get(it).toFlatList() }
            }.flatMap { card -> card.rules.allFaces.map { it.name } }
            .distinct()
            .sorted()
            .map { cards.cardPresentation(assertNotNull(cards.findGrpIdByNameAnyFace(it), it)) }
    }

    @Test
    fun `every standalone reminder in the starter decks moves with its own explanation`() {
        val stays = mutableListOf<String>()
        for (card in starterFaces()) {
            val text = card.rulesText ?: continue
            val anchors = card.mechanicHelp.filter { it.reminderAt != null }.associateBy { it.reminderAt }
            var start = 0
            for (line in text.lines()) {
                val (declaration, reminder) =
                    standalone.matchEntire(line)?.destructured ?: run {
                        start += line.length + 1
                        continue
                    }
                val help = anchors[start + declaration.length]
                if (help == null) stays += "${card.name}: $declaration" else assertEquals(reminder, help.description, card.name)
                start += line.length + 1
            }
            for ((at, help) in anchors) {
                assertTrue(text.startsWith(" (${help.description})", assertNotNull(at)), card.name)
            }
        }
        // Foretell costs {2} that only its reminder names, and "worthy" is a condition of this one card.
        assertEquals(listOf("Delayed Blast Fireball: Foretell {4}{R}{R}", "Mjölnir, Hammer of Thor: Equip worthy {1}"), stays)
    }

    /** The client checks the same faces in starter-deck-reading.test.ts. */
    @Test
    fun `the client reads the starter deck faces this projector writes`() {
        val json =
            Json {
                prettyPrint = true
                prettyPrintIndent = "  "
                explicitNulls = false
            }
        val faces =
            starterFaces().filter { "(" in it.rulesText.orEmpty() || it.mechanicHelp.isNotEmpty() }.map {
                GreCardMetaDto(
                    grpId = 1,
                    name = it.name,
                    manaCost = it.manaCost,
                    power = it.power,
                    toughness = it.toughness,
                    types = it.types,
                    subtypes = it.subtypes,
                    rulesText = it.rulesText,
                    mechanicHelp = it.mechanicHelp,
                )
            }
        val fixture = root.resolve("client/src/engine/testing/starter-deck-faces.json")
        val written = json.encodeToString(faces) + "\n"
        if (System.getenv("UPDATE_STARTER_DECK_FACES") == "1") Files.writeString(fixture, written)
        assertEquals(
            Json.parseToJsonElement(Files.readString(fixture)),
            Json.parseToJsonElement(written),
            "Run this test with UPDATE_STARTER_DECK_FACES=1 and review the change to $fixture",
        )
    }
}
