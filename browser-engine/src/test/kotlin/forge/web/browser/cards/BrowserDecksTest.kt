package forge.web.browser.cards

import forge.deck.DeckSection
import forge.web.browser.runtime.BrowserRuntime
import forge.web.browser.runtime.metadata
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import leyline.bridge.CompanionAction
import leyline.bridge.bootstrap.DeckLoader
import leyline.bridge.bootstrap.DeckRealizationException
import leyline.bridge.bootstrap.GameBootstrap
import leyline.bridge.bootstrap.designatedCompanion
import leyline.game.data.ForgeCardRepository
import leyline.game.state.GameBridge
import leyline.match.Match
import java.nio.file.Files
import java.nio.file.Path
import kotlin.test.BeforeTest
import kotlin.test.Test
import kotlin.test.assertContains
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertNotNull
import kotlin.test.assertNull

class BrowserDecksTest {
    @Test
    fun `selects the first matching printing across sections and registers both faces for play`() {
        val cards = ForgeCardRepository.open()
        val catalog =
            PrintingCatalog { name, set, number ->
                when {
                    name != "Delver of Secrets" || set != "ISD" -> -1
                    number == "51" -> 8
                    number == "52" -> 9
                    else -> -1
                }
            }
        val text =
            "[Deck]\n1 Delver of Secrets (ISD) 999\n1 Delver of Secrets (ISD) 51\n" +
                "58 Island (ISD) 51\n[Sideboard]\n1 Delver of Secrets (ISD) 52"
        val checked = BrowserDecks.check(cards, text, null, true, catalog)
        val selected = Printing("ISD", "51")
        assertEquals(selected, checked.mainboard.first().printing)
        assertNull(checked.mainboard.last().printing)
        assertEquals(selected, checked.sideboard.single().printing)
        assertNull(BrowserDecks.rejection(listOf(text), false, cards = cards))
        val source = BrowserDecks.source(text, cards, catalog) as leyline.domain.deck.DeckSource.Cards
        val front = source.cards.mainDeck.first().grpId
        assertEquals(selected, catalog[front])
        val back = cards.findLinkedFaces(front).single()
        assertEquals(selected, catalog[back])
        val metadata = Json.parseToJsonElement(cards.metadata("$front,$back", catalog)).jsonObject
        for (id in listOf(front, back)) {
            val face = metadata.getValue(id.toString()).jsonObject
            assertEquals("ISD", face.getValue("setCode").jsonPrimitive.content)
            assertEquals("51", face.getValue("collectorNumber").jsonPrimitive.content)
        }
        assertEquals(front, source.cards.sideboard.single().grpId)
    }

    @Test
    fun `partial import retains the edition when a maybeboard prevents line mapping`() {
        val text = "1 Sol Ring (CMM) 410\n1 Unlisted Example\nMaybeboard\n1 Island"
        val result = BrowserDecks.check(ForgeCardRepository.open(), text, null, import = true)
        assertEquals(2, result.partial.size)
        assertNull(result.partial.first().sourceLine)
        assertEquals(Printing("CMM", "410"), result.partial.first().printing)
    }

    @BeforeTest
    fun initializeCards() {
        GameBootstrap.initializeCardDatabase(quiet = true, lazyCards = true)
    }

    @Test
    fun `accepts every constructed starter deck`() {
        val root = Path.of(checkNotNull(System.getProperty("forge.web.test.root")))
        val decks =
            Files.newDirectoryStream(root.resolve("content/decks/constructed"), "*.txt").use { paths ->
                paths.toList().sortedBy { it.fileName.toString() }
            }
        check(decks.isNotEmpty())
        val cards = ForgeCardRepository.open()
        for (path in decks) {
            val text = Files.readString(path)
            val parsed = BrowserDecks.validate(text)
            assertEquals(60, parsed.get(DeckSection.Main).countAll())
            val checked = cards.validateWebDecklist(text, "constructed")
            assertEquals(60, checked.mainDeck.sumOf { it.quantity }, path.fileName.toString())
            check(checked.sideboard.isEmpty() && checked.companions.isEmpty())
        }
    }

    @Test
    fun `realizes both sections of a local course launch`() {
        val deck = BrowserDecks.validate("[Deck]\n40 Mountain\n[Sideboard]\n2 Lightning Bolt")
        assertEquals(40, deck.get(DeckSection.Main).countAll())
        assertEquals(2, deck.get(DeckSection.Sideboard).countAll())
        assertEquals("Lightning Bolt", deck.get(DeckSection.Sideboard).toFlatList().first().name)
    }

    @Test
    fun `draft validates forty main cards independently of the sideboard and allows drafted duplicates`() {
        val legal = "[Deck]\n35 Mountain\n5 Lightning Bolt\n[Sideboard]\n2 Paralyze"
        val short = legal.replace("35 Mountain", "34 Mountain")
        val deck = BrowserDecks.validate(legal, draft = true)
        assertEquals(40, deck.get(DeckSection.Main).countAll())
        assertEquals(2, deck.get(DeckSection.Sideboard).countAll())
        assertEquals(2, BrowserDecks.rejection(listOf(legal, short), commander = false, draft = true)?.seat)
        assertEquals(5, deck.get(DeckSection.Main).toFlatList().count { it.name == "Lightning Bolt" })
        assertContains(
            assertFailsWith<IllegalArgumentException> { BrowserDecks.validate(short, draft = true) }.message.orEmpty(),
            "40 main-deck cards",
        )
        assertEquals("draft", BrowserRuntime.runtimeConfig("draft-game", legal, legal, "draft").gameVariant)
    }

    @Test
    fun `rejects blank and all-sideboard decks`() {
        assertContains(assertFailsWith<IllegalArgumentException> { BrowserDecks.validate("  \n") }.message.orEmpty(), "blank")
        assertContains(
            assertFailsWith<IllegalArgumentException> { BrowserDecks.validate("Sideboard\n1 Mountain") }.message.orEmpty(),
            "main section is empty",
        )
    }

    @Test
    fun `preserves loader errors for unknown and malformed lines`() {
        assertFailsWith<DeckRealizationException> { BrowserDecks.validate("1 Not A Real Card") }
        assertFailsWith<DeckRealizationException> { BrowserDecks.validate("1 Mountain\nthis is not a deck line") }
    }

    @Test
    fun `rejects Commander sections for constructed games`() {
        val error = assertFailsWith<IllegalArgumentException> { BrowserDecks.validate("1 Mountain\nCommander\n1 Atraxa, Praetors' Voice") }
        assertContains(error.message.orEmpty(), "Unsupported deck section: Commander")
    }

    @Test
    fun `accepts and preserves Commander sections for Commander games`() {
        val deck = BrowserDecks.validate("99 Island\nCommander\n1 Empress Galina", commander = true)

        assertEquals(99, deck.get(DeckSection.Main).countAll())
        assertEquals(1, deck.get(DeckSection.Commander).countAll())
    }

    @Test
    fun `requires a Commander section for Commander games`() {
        val error = assertFailsWith<IllegalArgumentException> { BrowserDecks.validate("99 Island", commander = true) }
        assertContains(error.message.orEmpty(), "Commander section is empty")
    }

    @Test
    fun `names the first unplayable seat and a missing commander`() {
        val commander = "99 Island\nCommander\n1 Empress Galina"

        assertNull(BrowserDecks.rejection(listOf(commander, commander), commander = true))
        assertEquals(
            BrowserDecks.Rejection(2, "no-commander", "Commander section is empty"),
            BrowserDecks.rejection(listOf(commander, "99 Island"), commander = true),
        )
        assertEquals("invalid", BrowserDecks.rejection(listOf("  \n", commander), commander = true)?.problem)
        assertEquals(1, BrowserDecks.rejection(listOf("1 Not A Real Card", "60 Island"), commander = false)?.seat)
        assertEquals(4, BrowserDecks.rejection(listOf(commander, commander, commander, "99 Island"), commander = true)?.seat)
    }

    @Test
    fun `browser runtime carries stable identity and Commander variant`() {
        val commander = BrowserRuntime.runtimeConfig("browser-stable", "deck one", "deck two", "commander")
        val constructed = BrowserRuntime.runtimeConfig("browser-other", "deck one", "deck two", "constructed")

        assertEquals("browser-stable", commander.matchId)
        assertEquals("commander", commander.gameVariant)
        assertNull(constructed.gameVariant)
    }

    @Test
    fun `browser runtime carries inline puzzle without decks`() {
        val puzzle = BrowserRuntime.runtimeConfig("browser-puzzle", "", "", "puzzle", "bolt-at-three-v1", "[metadata]\nGoal:Win")
        assertNull(puzzle.seat1)
        assertNull(puzzle.seat2)
        assertEquals("bolt-at-three-v1", puzzle.puzzleDefinition?.identity)
        assertEquals("[metadata]\nGoal:Win", puzzle.puzzleDefinition?.content)
    }

    @Test
    fun `rejects oversized quantities from the parsed card representation`() {
        val error = assertFailsWith<IllegalArgumentException> { BrowserDecks.validate(List(6) { "99 Mountain" }.joinToString("\n")) }
        assertContains(error.message.orEmpty(), "more than 500")

        assertFailsWith<DeckRealizationException> { BrowserDecks.validate("2147483647 Mountain") }
    }

    @Test
    fun `rejects oversized text before parsing`() {
        val text = "1 Mountain\n" + "#".repeat(32_768)
        val error = assertFailsWith<IllegalArgumentException> { BrowserDecks.validate(text) }
        assertContains(error.message.orEmpty(), "exceeds 32768")
    }

    @Test
    fun `rejects lone Background but preserves its legal pair before browser startup`() {
        val lone = "[Commander]\n1 Raised by Giants\n[Deck]\n99 Forest"
        val error = assertFailsWith<IllegalArgumentException> { BrowserDecks.validate(lone, commander = true) }
        assertContains(error.message.orEmpty(), "Background without")
        val pair = "[Commander]\n1 Wilson, Refined Grizzly\n1 Raised by Giants\n[Deck]\n98 Forest"
        assertEquals(2, BrowserDecks.validate(pair, commander = true).getCommanders().size)
        val single = "[Commander]\n1 Wilson, Refined Grizzly\n[Deck]\n99 Forest"
        assertEquals(1, BrowserDecks.validate(single, commander = true).getCommanders().size)
    }

    @Test
    fun `validates Partner pairing and combined identity before browser startup`() {
        val pair = "[Commander]\n1 Rograkh, Son of Rohgahh\n1 Yoshimaru, Ever Faithful\n[Deck]\n"
        val valid = BrowserDecks.validate(pair + "98 Plains", commander = true)
        assertEquals(2, valid.get(DeckSection.Commander).countAll())
        assertContains(
            assertFailsWith<IllegalArgumentException> {
                BrowserDecks.validate(pair + "98 Island", commander = true)
            }.message.orEmpty(),
            "color identity",
        )
        assertContains(
            assertFailsWith<IllegalArgumentException> {
                BrowserDecks.validate(
                    "[Commander]\n1 Rograkh, Son of Rohgahh\n1 Isamaru, Hound of Konda\n[Deck]\n98 Plains",
                    commander = true,
                )
            }.message.orEmpty(),
            "illegal commander partnership",
        )
        assertContains(
            assertFailsWith<IllegalArgumentException> {
                BrowserDecks.validate("[Commander]\n2 Rograkh, Son of Rohgahh\n[Deck]\n98 Mountain", commander = true)
            }.message.orEmpty(),
            "exactly one copy",
        )
    }

    @Test
    fun `an import keeps every card of a list its commanders make illegal, which still cannot start`() {
        val cards = ForgeCardRepository.open()
        listOf(
            Triple(listOf("Krenko, Mob Boss"), listOf("Counterspell", "Llanowar Elves"), "color identity: "),
            Triple(listOf("Goblin Guide"), listOf("Lightning Bolt"), "Goblin Guide can't be a commander"),
            Triple(listOf("Krenko, Mob Boss", "Purphoros, God of the Forge"), listOf("Lightning Bolt"), "illegal commander partnership"),
        ).forEach { (commanders, spells, problem) ->
            val lands = BrowserDecks.Row("Mountain", 100 - commanders.size - spells.size)
            val text =
                (listOf("[Commander]") + commanders.map { "1 $it" } + "[Deck]" + spells.map { "1 $it" } + "${lands.quantity} Mountain")
                    .joinToString("\n")
            val imported = BrowserDecks.check(cards, text, null, import = true)

            assertEquals(commanders.map { BrowserDecks.Row(it, 1) }, imported.commandZone)
            assertEquals(spells.map { BrowserDecks.Row(it, 1) } + lands, imported.mainboard)
            assertContains(imported.errors.single(), problem)
            assertEquals(imported.errors, BrowserDecks.check(cards, text, "commander", import = false).errors)
            assertNotNull(BrowserDecks.rejection(listOf(text), commander = true))
        }
        // The deck editor reads this as an unfinished deck, not as a problem of its commander.
        assertEquals(
            listOf("No valid cards in deck"),
            BrowserDecks.check(cards, "[Commander]\n1 Krenko, Mob Boss", "commander", import = false).errors,
        )
    }

    @Test
    fun `checks minimum Commander brackets against the launch list and explains the combo`() {
        val cards = ForgeCardRepository.open()
        val root = Path.of(checkNotNull(System.getProperty("forge.web.test.root"))).resolve("content/decks/commander")
        val goblins = Files.readString(root.resolve("Krenko - Goblin Swarm.txt"))
        val checked = BrowserDecks.check(cards, goblins, "commander", import = false)
        assertEquals(emptyList(), checked.errors)
        assertEquals(4, checked.bracket?.minimum)
        assertContains(checkNotNull(checked.bracket).explanation, "Blasphemous Act")
        assertContains(checked.bracket.explanation, "Repercussion")
        val counters = Files.readString(root.resolve("Atraxa - Counter Growth.txt"))
        assertEquals(1, BrowserDecks.check(cards, counters, "commander", import = false).bracket?.minimum)
        assertNull(BrowserDecks.check(cards, goblins, null, import = true).bracket)
        assertNull(BrowserDecks.check(cards, "60 Mountain", "constructed", import = false).bracket)
        assertNull(BrowserDecks.check(cards, "99 Island", "commander", import = false).bracket)
    }

    @Test
    fun `checks product decklists by card name`() {
        val cards = ForgeCardRepository.open()
        val imported = BrowserDecks.check(cards, "Deck\n2 dead // gone\n1 Gone\n57 Forest\nSideboard\n1 Negate", null, import = true)
        assertEquals(
            listOf(BrowserDecks.Row("Dead // Gone", 2), BrowserDecks.Row("Dead // Gone", 1), BrowserDecks.Row("Forest", 57)),
            imported.mainboard,
        )
        assertEquals(listOf(BrowserDecks.Row("Negate", 1)), imported.sideboard)
        assertEquals(emptyList(), imported.errors)

        assertEquals(listOf("Card not found: Not A Real Card"), BrowserDecks.check(cards, "4 Not A Real Card", null, import = true).errors)
        assertContains(
            BrowserDecks.check(cards, "Commander\n1 Bloodthirsty Conqueror\nDeck\n99 Swamp", null, import = true).errors.single(),
            "can't be a commander",
        )
        assertContains(
            BrowserDecks.check(cards, "5 Lightning Bolt\n55 Mountain", "constructed", import = false).errors.single(),
            "at most 4",
        )
        assertEquals(listOf("Unsupported game format."), BrowserDecks.check(cards, "60 Mountain", "vintage", import = false).errors)
        assertEquals(emptyList(), BrowserDecks.check(cards, "60 Mountain", "constructed", import = false).errors)
    }

    @Test
    fun `CSV import returns parsed quantities and sections for repair without matching other fields`() {
        val cards = ForgeCardRepository.open()
        val text =
            """
            [Deck]
            "Card Name","Set","Count"
            "Forest","Unlisted Example, ""Other"" Name","40"
            "Forest","ABC","20"
            "Unlisted Example, ""Other"" Name","ABC","2"
            "Unlisted Example, ""Other"" Name","ABC","3"
            [Sideboard]
            "Negate","ABC","1"
            "Unlisted Example, ""Other"" Name","ABC","4"
            """.trimIndent()
        val expectedName = """Unlisted Example, "Other" Name"""
        val imported = BrowserDecks.check(cards, text, null, import = true)
        assertEquals(
            listOf(
                BrowserDecks.ParsedRow("Forest", 40, "main", true),
                BrowserDecks.ParsedRow("Forest", 20, "main", true),
                BrowserDecks.ParsedRow(expectedName, 2, "main", false),
                BrowserDecks.ParsedRow(expectedName, 3, "main", false),
                BrowserDecks.ParsedRow("Negate", 1, "sideboard", true),
                BrowserDecks.ParsedRow(expectedName, 4, "sideboard", false),
            ),
            imported.partial,
        )
        assertEquals(List(3) { "Card not found: $expectedName" }, imported.errors)
        val strict = BrowserDecks.check(cards, text, "constructed", import = false)
        assertEquals(imported.errors, strict.errors)
        assertEquals(emptyList(), strict.mainboard)
        assertEquals(emptyList(), strict.partial)
    }

    @Test
    fun `an unknown name still counts when a headerless list is split into sections`() {
        val cards = ForgeCardRepository.open()

        fun rows(text: String) = BrowserDecks.check(cards, text, null, import = true).partial.map { it.sourceLine to it.section }
        assertEquals(listOf(0 to "main", 1 to "main", 3 to "sideboard"), rows("56 Forest\n4 Unlisted Example\n\n15 Naturalize"))
        assertEquals(listOf(0 to "main", 2 to "main", 3 to "main"), rows("60 Forest\n\n15 Naturalize\n1 Unlisted Example"))
    }

    @Test
    fun `Commander checks the companion against the full starting deck and carries the designation`() {
        val cards = ForgeCardRepository.open()
        val name = "Lurrus of the Dream-Den"
        val text = "[Commander]\n1 Elas il-Kor, Sadistic Pilgrim\n[Deck]\n99 Plains\n[Companion]\n1 $name"

        fun check(list: String) = BrowserDecks.check(cards, list, "commander", import = true)
        val imported = check(text)
        assertEquals(emptyList(), imported.errors)
        assertEquals(listOf(BrowserDecks.Row(name, 1)), imported.companions)
        assertNull(BrowserDecks.rejection(listOf(text), true, cards = cards))
        assertContains(check(text.replace("Elas il-Kor, Sadistic Pilgrim", "Teysa Karlov")).errors.single(), "condition")
        assertContains(check(text.replace("99 Plains", "98 Plains\n1 Serra Angel")).errors.single(), "condition")
        assertContains(check(text.replace("99 Plains", "98 Plains\n1 $name")).errors.single(), "already includes")
        assertContains(check(text.replace(name, "Sol Ring")).errors.single(), "Companion")
        assertContains(check(text.replace(name, "Zirda, the Dawnwaker")).errors.single(), "color identity")
        assertContains(check(text.replace("1 $name", "2 $name")).errors.single(), "exactly one")
    }

    @Test
    fun `Constructed checks a designated companion outside the main deck and counts it in the sideboard once`() {
        val cards = ForgeCardRepository.open()
        val name = "Lurrus of the Dream-Den"
        val text = "[Companion]\n1 $name\n[Deck]\n60 Plains\n[Sideboard]\n14 Swamp"

        fun rejection(list: String) = BrowserDecks.rejection(listOf(list), false, cards = cards)?.detail
        val imported = BrowserDecks.check(cards, text, "constructed", import = true)
        assertEquals(listOf(BrowserDecks.Row(name, 1)), imported.companions)
        assertNull(rejection(text))
        val source = BrowserDecks.source(text, cards)
        val deck = DeckLoader.load(source, cards::findNameByGrpId)
        assertEquals(name, deck.designatedCompanion)
        assertEquals(15, deck.get(DeckSection.Sideboard).countAll())
        assertNull(rejection("$text\n1 $name"))
        assertContains(rejection(text.replace("14 Swamp", "15 Swamp"))!!, "sideboard")
        assertContains(rejection(text.replace("60 Plains", "59 Plains"))!!, "60")
        assertContains(rejection(text.replace("60 Plains", "59 Plains\n1 Serra Angel"))!!, "condition")
        assertNull(rejection(text.replace(name, "Lutri, the Spellchaser")))
        assertContains(rejection(text.replace(name, "Yorion, Sky Nomad"))!!, "condition")
        assertNull(rejection(text.replace(name, "Yorion, Sky Nomad").replace("60 Plains", "80 Plains")))
    }

    @Test
    fun `Commander launches an unnamed companion or the named one among eligible sideboard cards`() {
        val cards = ForgeCardRepository.open()
        val lurrus = "Lurrus of the Dream-Den"
        val jegantha = "Jegantha, the Wellspring"
        val deck = "[Commander]\n1 Jenson Carthalion, Druid Exile\n[Deck]\n99 Plains\n[Sideboard]\n1 $lurrus"
        val named = "$deck\n1 $jegantha\n[Companion]\n1 $jegantha"
        assertNull(BrowserDecks.rejection(listOf(deck), true, cards = cards))
        assertNull(BrowserDecks.rejection(listOf(named), true, cards = cards))

        val match = Match("commander-companions", GameBridge(cardRepository = cards))
        try {
            match.start(
                seed = 1,
                deck1 = BrowserDecks.source(deck, cards),
                deck2 = BrowserDecks.source(named, cards),
                variant = "commander",
            )
            val players = checkNotNull(match.bridge.getGame()).players
            assertEquals(listOf(lurrus, jegantha), players.map { CompanionAction.chosenCard(it)?.name })
        } finally {
            match.close()
        }
    }
}
