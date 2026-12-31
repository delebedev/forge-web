package forge.web.browser.cards

import forge.deck.DeckSection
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
}
