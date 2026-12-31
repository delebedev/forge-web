package forge.web.browser.cards

import forge.util.Lang
import forge.web.browser.cards.help.GreMechanicHelpDto
import forge.web.browser.cards.help.forgeMechanicHelp
import leyline.bridge.bootstrap.GameBootstrap
import leyline.game.data.ForgeCardRepository
import kotlin.test.BeforeTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertTrue

class CardMechanicHelpTest {
    @BeforeTest
    fun initializeCards() {
        GameBootstrap.initializeCardDatabase(quiet = true, lazyCards = true)
    }

    @Test
    fun `projects protection from a color without an extra preposition`() {
        Lang.createInstance("en-US")
        val row = forgeMechanicHelp(listOf("Protection from blue")).single()

        assertEquals("Protection from blue", row.title)
        assertEquals("This creature can't be blocked, targeted, dealt damage, or equipped/enchanted by blue.", row.description)
    }

    @Test
    fun `projects public keyword help and ignores internal keyword directives`() {
        assertEquals(
            listOf(
                GreMechanicHelpDto(
                    keyword = "Ninjutsu",
                    title = "Ninjutsu",
                    description =
                        "Return an unblocked attacker you control to hand: " +
                            "Put this card onto the battlefield from your hand tapped and attacking.",
                    cost = "{2}{B}",
                ),
            ),
            forgeMechanicHelp(listOf("Ninjutsu:2 B", "etbCounter:Menace:1")),
        )
    }

    @Test
    fun `uses the inspected face mechanics`() {
        val cards = ForgeCardRepository.open()
        val grpId = requireNotNull(cards.findGrpIdByNameAnyFace("Insectile Aberration"))

        assertTrue(cards.cardPresentation(grpId, false).mechanicHelp.any { it.keyword == "Flying" })
    }

    @Test
    fun `anchors action and contextual gift explanations to their exact face`() {
        val cards = ForgeCardRepository.open()

        fun inspect(name: String) = cards.cardPresentation(assertNotNull(cards.findGrpIdByNameAnyFace(name)))

        fun lifted(
            card: GreCardMetaDto,
            keyword: String,
        ): GreMechanicHelpDto {
            val row = card.mechanicHelp.single { it.keyword == keyword }
            val start = assertNotNull(row.reminderAt)
            assertTrue(assertNotNull(card.rulesText).startsWith(" (${row.description})", start))
            assertEquals(1, row.version)
            return row
        }
        assertEquals("Gift a Treasure", lifted(inspect("Bilbo's Gambit"), "Gift").title)
        assertEquals("Gift a Food", lifted(inspect("Nocturnal Hunger"), "Gift").title)
        assertEquals("{1}{W}", lifted(inspect("Starfield Shepherd"), "Warp").cost)
        assertEquals("{G}", lifted(inspect("Loading Zone"), "Warp").cost)
        val quasit = inspect("Bothersome Quasit")
        assertEquals(listOf("Menace", "Goad"), quasit.mechanicHelp.map { it.keyword })
        assertEquals("Goad", lifted(quasit, "Goad").title)
        val instant = lifted(inspect("Parting Gust"), "Gift")
        assertEquals("Gift a tapped Fish", instant.title)
        assertTrue(instant.description.endsWith("before its other effects."))
        val creature = lifted(inspect("Octomancer"), "Gift")
        assertEquals("Gift an Octopus", creature.title)
        assertTrue("when it enters" in creature.description)
        assertTrue(inspect("Cruelclaw's Heist").mechanicHelp.none { it.keyword == "Gift" })
        assertTrue(inspect("Dragonborn Immolator").mechanicHelp.none { it.keyword == "Gift" })
        assertTrue(inspect("Watery Grave").mechanicHelp.isEmpty())
        assertTrue(inspect("Cache Grab").mechanicHelp.isEmpty())
        assertEquals("{4}", lifted(inspect("Burst Lightning"), "Kicker").cost)
        assertEquals("Bargain", lifted(inspect("Torch the Tower"), "Bargain").title)
        assertEquals("Protection from blue", lifted(inspect("Goblin Piledriver"), "Protection").title)
    }

    private fun titles(name: String): List<String> {
        val cards = ForgeCardRepository.open()
        return cards.cardPresentation(assertNotNull(cards.findGrpIdByNameAnyFace(name), name)).mechanicHelp.map { it.title }
    }

    @Test
    fun `the glossary explains rules words inside sentences and lists`() {
        assertEquals(listOf("Flying", "Vigilance", "Double strike", "Lifelink", "Indestructible", "Protection"), titles("Akroma's Will"))
        assertEquals(listOf("Flying", "Ward"), titles("Miirym, Sentinel Wyrm"))
        assertEquals(listOf("Haste", "Shroud", "Equip"), titles("Lightning Greaves"))
        assertEquals(listOf("Mill"), titles("Aftermath Analyst"))
        assertEquals(listOf("Flying", "First Strike", "Lifelink", "Protection"), titles("Baneslayer Angel"))
        assertEquals(listOf("Treasure"), titles("Treasure Vault"))
    }

    @Test
    fun `a printed explanation of a rules word moves in the card's own words`() {
        val cards = ForgeCardRepository.open()
        for ((name, title, words) in listOf(
            Triple(
                "An Offer You Can't Refuse",
                "Treasure",
                "They're artifacts with \"{T}, Sacrifice this token: Add one mana of any color.\"",
            ),
            Triple("Lightning Greaves", "Shroud", "It can't be the target of spells or abilities."),
        )) {
            val card = cards.cardPresentation(assertNotNull(cards.findGrpIdByNameAnyFace(name), name))
            val help = card.mechanicHelp.single { it.title == title }
            assertEquals(words, help.description)
            assertTrue(assertNotNull(card.rulesText).startsWith(" ($words)", assertNotNull(help.reminderAt)), name)
        }
    }

    @Test
    fun `the glossary leaves alone names and lines whose brackets stay on the card`() {
        for (name in listOf("Food Fight", "Aether Flash", "Blood Artist")) {
            assertEquals(emptyList(), titles(name), name)
        }
        // Only the reminder says that foretelling costs {2}; "worthy" is a condition of this one card.
        assertTrue("Foretell" !in titles("Delayed Blast Fireball"))
        assertTrue("Equip" !in titles("Mjölnir, Hammer of Thor"))
        assertEquals(listOf("Equip"), titles("Dragonfire Blade"))
        // A list of colors is explained as a whole, never as its first color.
        assertTrue("Protection" in titles("Oversoul of Dusk"))
    }

    @Test
    fun `projects printed rules text for the inspected face`() {
        val cards = ForgeCardRepository.open()
        val grpId = requireNotNull(cards.findGrpIdByNameAnyFace("The Restoration of Eiganjo"))

        val text = requireNotNull(cards.cardPresentation(grpId, false).rulesText)

        assertTrue(text.contains("I — Search your library"))
        assertTrue(text.contains("III — Exile this Saga"))
    }

    @Test
    fun `projects visual values and face layout`() {
        val cards = ForgeCardRepository.open()
        val walker = cards.cardPresentation(requireNotNull(cards.findGrpIdByNameAnyFace("Liliana of the Veil")))
        val battle = cards.cardPresentation(requireNotNull(cards.findGrpIdByNameAnyFace("Invasion of Zendikar")))
        val split = cards.cardPresentation(requireNotNull(cards.findDeckGrpIdByName("Dead // Gone")))

        assertEquals("3", walker.loyalty)
        assertEquals("3", battle.defense)
        assertEquals("Transform", battle.faceLayout)
        assertEquals("Split", split.faceLayout)
        val sourceId = requireNotNull(cards.findGrpIdByName("Sidewinder Sliver"))
        val grantId = requireNotNull(cards.findByGrpId(sourceId)).grantedKeywordAbilityIds.getValue("Flanking")
        val grant = cards.cardPresentation(sourceId, true).abilities.getValue(grantId)
        assertEquals("Flanking", grant.keyword)
        assertTrue(grant.text.contains("-1/-1"))
    }

    @Test
    fun `preserves parameters on registered token keywords`() {
        val cards = ForgeCardRepository.open()
        val grpId = requireNotNull(cards.findTokenGrpIdByScript("w_1_1_human_ward"))
        val ward = requireNotNull(cards.cardPresentation(grpId, false).mechanicHelp.singleOrNull { it.keyword == "Ward" })

        assertEquals("{2}", ward.cost)
    }
}
