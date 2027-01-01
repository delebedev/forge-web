package forge.web.browser.cards

import forge.web.browser.cards.help.GreMechanicHelpDto
import forge.web.browser.cards.help.forgeMechanicHelp
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.encodeToJsonElement
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import leyline.bridge.bootstrap.GameBootstrap
import leyline.game.InMemoryCardRepository
import leyline.game.data.AbilityLocalization
import leyline.game.data.ForgeCardRepository
import leyline.game.data.KeywordAbilityIds
import wotc.mtgo.gre.external.messaging.Messages.ManaColor
import kotlin.test.BeforeTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

class CardProjectorTest {
    private lateinit var cards: ForgeCardRepository

    @BeforeTest
    fun initializeCards() {
        GameBootstrap.initializeCardDatabase(quiet = true, lazyCards = true)
        cards = ForgeCardRepository.open()
    }

    @Test
    fun `combined split cards link both faces in order and each face links only its sibling`() {
        fun card(name: String) = cards.cardPresentation(assertNotNull(cards.findGrpIdByNameAnyFace(name), name))

        val suite = card("Surgical Suite")
        val hospital = card("Hospital Room")
        val room = card("Surgical Suite // Hospital Room")
        listOf(room, suite, hospital).forEach { assertTrue("Room" in it.subtypes.orEmpty().split(' '), it.name) }
        assertEquals(listOf(suite.grpId, hospital.grpId), room.linkedFaceGrpIds)
        assertEquals(listOf(hospital.grpId), suite.linkedFaceGrpIds)
        assertEquals(listOf(suite.grpId), hospital.linkedFaceGrpIds)

        val fireIce = card("Fire // Ice")
        val faces = fireIce.linkedFaceGrpIds.map { cards.cardPresentation(it) }
        assertEquals(listOf("Fire", "Ice"), faces.map { it.name })
        assertEquals(listOf(faces[1].grpId), faces[0].linkedFaceGrpIds)
        assertEquals(listOf(faces[0].grpId), faces[1].linkedFaceGrpIds)
        assertTrue(card("SP//dr, Piloted by Peni").linkedFaceGrpIds.isEmpty())
    }

    @Test
    fun `mana offers carry their own printed source costs even with identical effects`() {
        fun abilities(name: String) = cards.cardPresentation(assertNotNull(cards.findGrpIdByName(name)), true).abilities.values

        val heart = abilities("Heart of Ramos")
        assertEquals(listOf("Add {R}.", "Add {R}."), heart.map { it.text })
        assertTrue(heart.single { it.tapsSource }.otherActivationCost == null)
        assertEquals("Sacrifice this permanent", heart.single { !it.tapsSource }.otherActivationCost)
        assertTrue(abilities("Forest").any { it.tapsSource })
        assertTrue(abilities("Rain of Filth").any { it.otherActivationCost == "Sacrifice this permanent" })
    }

    @Test
    fun `ability metadata keeps loyalty costs and face order`() {
        val jace = assertNotNull(cards.findGrpIdByName("Jace Beleren"))
        val meta = cards.cardPresentation(jace, true)
        val order = meta.loyaltyAbilityGrpIds
        assertEquals(listOf("+2", "−1", "−10"), order.map { meta.abilities.getValue(it).loyaltyCost })
        assertEquals(emptyList(), cards.cardPresentation(jace).loyaltyAbilityGrpIds)
    }

    @Test
    fun `granted cycling has a price-free title and keeps its rules description`() {
        val enchantment = assertNotNull(cards.findGrpIdByName("Tectonic Reformation"))
        val meta = cards.cardPresentation(enchantment, true)
        val grantId = assertNotNull(cards.findGrantedKeywordAbilityGrpId(enchantment, "Cycling:R"))
        val cycling = meta.abilities.getValue(grantId)
        assertEquals("Cycling", cycling.keywordTitle)
        assertEquals("{R}", cycling.manaCost)
        assertTrue(cycling.text.contains("discard", ignoreCase = true))
        assertTrue(cycling.text.contains("draw a card", ignoreCase = true))
    }

    @Test
    fun `ability metadata sends the amounts of printed and granted Fabricate`() {
        fun amount(ability: GreAbilityMetaDto) = Json.encodeToJsonElement(ability).jsonObject["fabricateAmount"]?.jsonPrimitive?.intOrNull

        val printed =
            mapOf(
                "Glint-Sleeve Artisan" to 1,
                "Weaponcraft Enthusiast" to 2,
                "Marionette Master" to 3,
                "Cayth, Famed Mechanist" to 1,
            )
        for ((name, expected) in printed) {
            val id = assertNotNull(cards.findGrpIdByName(name), name)
            val abilities = cards.cardPresentation(id, true).abilities
            assertEquals(expected, amount(abilities.values.single { it.keyword == "Fabricate" }), name)
        }
        val cayth = assertNotNull(cards.findGrpIdByName("Cayth, Famed Mechanist"))
        val granted = assertNotNull(cards.findGrantedKeywordAbilityGrpId(cayth, "Fabricate:1"))
        assertEquals(1, amount(cards.cardPresentation(cayth, true).abilities.getValue(granted)))
    }

    @Test
    fun `other keyword declarations do not send a Fabricate amount`() {
        for (name in listOf("Smuggler's Copter", "Kodama of the Center Tree")) {
            val id = assertNotNull(cards.findGrpIdByName(name), name)
            val abilities = cards.cardPresentation(id, true).abilities.values
            val keyword = if (name == "Smuggler's Copter") "Crew" else "Soulshift X"
            assertTrue(abilities.any { it.keyword == keyword }, name)
            assertTrue(abilities.none { "fabricateAmount" in Json.encodeToJsonElement(it).jsonObject }, name)
        }
    }

    @Test
    fun `alternative cost rows retain their base even without localized keyword text`() {
        val id = assertNotNull(cards.findGrpIdByName("Path of Peril"))
        val cleave = assertNotNull(cards.findKeywordAbilityGrpId(id, KeywordAbilityIds.CLEAVE))
        val meta = cards.cardPresentation(id, true)
        assertEquals(KeywordAbilityIds.CLEAVE, meta.abilities[cleave]?.baseId)
        assertTrue(meta.abilities.any { (key, row) -> key != cleave && row.baseId == null })
    }

    @Test
    fun `emblem creator metadata includes its hidden effect abilities`() {
        val id = assertNotNull(cards.findGrpIdByNameAnyFace("Sephiroth, One-Winged Angel"))
        val hidden = assertNotNull(cards.findByGrpId(id)).hiddenAbilityIds
        assertTrue(hidden.isNotEmpty())
        val meta = cards.cardPresentation(id, true)
        assertTrue(hidden.any { meta.abilities[it.first]?.text?.contains("Whenever a creature dies") == true })
        assertTrue(cards.cardPresentation(id).abilities.isEmpty())
    }

    @Test
    fun `ordinary card retains printed text and structured Menace help`() {
        val card = cards.cardPresentation(assertNotNull(cards.findGrpIdByName("Goblin Trailblazer")), true)
        assertEquals("Goblin Trailblazer", card.name)
        assertEquals("{1}{R}", card.manaCost)
        assertEquals("2", card.power)
        assertEquals("1", card.toughness)
        assertEquals("Menace (This creature can't be blocked except by two or more creatures.)", card.rulesText)
        assertEquals(
            listOf(
                GreMechanicHelpDto(
                    "Menace",
                    "Menace",
                    "This creature can't be blocked except by two or more creatures.",
                    version = 1,
                    reminderAt = "Menace".length,
                ),
            ),
            card.mechanicHelp,
        )
        assertNull(card.tokenScript)
        assertNotNull(card.setCode)
        assertEquals("Common", card.rarity)
    }

    @Test
    fun `printed mana costs preserve every symbol in order`() {
        val costs =
            mapOf(
                "Jinnie Fay, Jetmir's Second" to "{R/G}{G}{G/W}",
                "Dismember" to "{1}{B/P}{B/P}",
                "Spectral Procession" to "{2/W}{2/W}{2/W}",
                "Fireball" to "{X}{R}",
                "Ornithopter" to "{0}",
                "Forest" to null,
                "Ancestral Vision" to null,
                "Insectile Aberration" to null,
            )
        for ((name, expected) in costs) {
            val id = assertNotNull(cards.findGrpIdByNameAnyFace(name), name)
            assertEquals(expected, cards.cardPresentation(id).manaCost, name)
        }
    }

    @Test
    fun `type lines retain supertypes without changing core types or subtypes`() {
        val types =
            mapOf(
                "Gorma, the Gullet" to "Legendary Creature",
                "Forest" to "Basic Land",
                "Snow-Covered Forest" to "Basic Snow Land",
                "Goblin Trailblazer" to "Creature",
                "Insectile Aberration" to "Creature",
            )
        for ((name, expected) in types) {
            val id = assertNotNull(cards.findGrpIdByNameAnyFace(name), name)
            assertEquals(expected, cards.cardPresentation(id).types, name)
        }
        val gorma = cards.cardPresentation(assertNotNull(cards.findGrpIdByName("Gorma, the Gullet")))
        assertEquals("Pest Frog", gorma.subtypes)
        val maritLage = cards.cardPresentation(assertNotNull(cards.findTokenGrpIdByScript("marit_lage")))
        assertEquals("marit_lage", maritLage.tokenScript)
        assertEquals("Legendary Creature", maritLage.types)
        assertEquals("Avatar", maritLage.subtypes)
    }

    @Test
    fun `type lines support enum fallback and deduplicate named supertypes`() {
        val memory = InMemoryCardRepository()
        val base = assertNotNull(cards.findByGrpId(assertNotNull(cards.findGrpIdByName("Gorma, the Gullet"))))
        memory.registerData(base.copy(grpId = 1, typeNames = emptyList()), "Enum fallback")
        memory.registerData(base.copy(grpId = 2, typeNames = listOf("Legendary", "Creature")), "Named types")
        memory.registerData(base.copy(grpId = 3, typeNames = listOf("")), "Blank names")
        assertEquals("Legendary Creature", memory.cardPresentation(1).types)
        assertEquals("Legendary Creature", memory.cardPresentation(2).types)
        assertEquals("Legendary Creature", memory.cardPresentation(3).types)
    }

    @Test
    fun `split face identity is not a token`() {
        val parent = assertNotNull(cards.findGrpIdByName("Fire // Ice"))
        val faces = cards.findLinkedFaces(parent)
        assertTrue(faces.isNotEmpty())
        for (face in faces) {
            val meta = cards.cardPresentation(face)
            assertEquals(cards.findNameByGrpId(face), meta.name)
            assertNull(meta.tokenScript, meta.name.orEmpty())
        }
    }

    @Test
    fun `shared-name token identities each keep their own script and rules`() {
        // Two token scripts print the same name, so the name alone cannot pick one identity.
        val decayed = assertNotNull(cards.findTokenGrpIdByScript("b_2_2_zombie_decayed"))
        val plain = assertNotNull(cards.findTokenGrpIdByScript("b_2_2_zombie"))
        val name = assertNotNull(cards.findNameByGrpId(decayed))
        assertEquals(name, cards.findNameByGrpId(plain))
        assertNull(cards.findTokenGrpIdByName(name))
        assertEquals("b_2_2_zombie_decayed", cards.cardPresentation(decayed).tokenScript)
        assertEquals("Decayed", cards.cardPresentation(decayed).rulesText)
        assertEquals("b_2_2_zombie", cards.cardPresentation(plain).tokenScript)
        assertNull(cards.cardPresentation(plain).rulesText)
    }

    @Test
    fun `a token several cards make is a token, whichever card makes it`() {
        for (maker in listOf("Germinate Recruits", "Stingerquill Charm")) {
            val card = assertNotNull(cards.findByGrpId(assertNotNull(cards.findGrpIdByName(maker))))
            val cadet = cards.cardPresentation(card.tokenGrpIds.values.single())
            assertEquals("Cadet", cadet.name)
            assertEquals("cadet", cadet.tokenScript)
            assertNull(cadet.setCode)
        }
    }

    @Test
    fun `inspected linked face retains its own rules and layout`() {
        val front = cards.cardPresentation(assertNotNull(cards.findGrpIdByName("Delver of Secrets")))
        val back = cards.cardPresentation(assertNotNull(cards.findGrpIdByNameAnyFace("Insectile Aberration")))
        assertEquals(listOf(back.grpId), front.linkedFaceGrpIds)
        assertEquals("Insectile Aberration", back.name)
        assertEquals("Transform", back.faceLayout)
        assertEquals("3", back.power)
        assertEquals("2", back.toughness)
        assertTrue(back.mechanicHelp.any { it.keyword == "Flying" })
        assertNull(back.tokenScript)
        assertNotNull(front.setCode)
        assertEquals(front.setCode, back.setCode)
        assertEquals(front.rarity, back.rarity)
    }

    @Test
    fun `token name collision never borrows the ordinary card text`() {
        val token = cards.cardPresentation(assertNotNull(cards.findTokenGrpIdByScript("scrap")))
        assertEquals("scrap", token.tokenScript)
        assertNull(token.rulesText)
        assertNull(token.setCode)
        assertNull(token.rarity)
        val clue = cards.cardPresentation(assertNotNull(cards.findTokenGrpIdByScript("c_a_clue_draw")))
        assertEquals("c_a_clue_draw", clue.tokenScript)
        assertEquals("{2}, Sacrifice this token: Draw a card.", clue.rulesText)
        val ward = cards.cardPresentation(assertNotNull(cards.findTokenGrpIdByScript("w_1_1_human_ward")))
        assertEquals("{2}", ward.mechanicHelp.single { it.keyword == "Ward" }.cost)
    }

    @Test
    fun `unsupported parameterized mechanics retain their full reminder and cost`() {
        val dash = cards.cardPresentation(assertNotNull(cards.findGrpIdByName("Zurgo Bellstriker")))
        assertTrue(assertNotNull(dash.rulesText).contains("Dash {1}{R} (You may cast this spell for its dash cost."))
        assertTrue(dash.mechanicHelp.none { it.keyword == "Dash" })
        assertEquals("{2}{B}", forgeMechanicHelp(listOf("Ninjutsu:2 B")).single().cost)
    }

    @Test
    fun `modal ability metadata retains mode lines and expands the nickname`() {
        val id = assertNotNull(cards.findGrpIdByName("Lobelia, Defender of Bag End"))
        val modal = assertNotNull(cards.lookupModalOptions(id))
        val abilities = cards.cardPresentation(id, true).abilities
        val parent = abilities.getValue(modal.parentGrpId)

        assertEquals(modal.childGrpIds, parent.modalChildGrpIds)
        assertEquals(
            listOf(
                "Choose one —",
                "• Until end of turn, you may play a card exiled with Lobelia without paying its mana cost.",
                "• Each opponent loses 2 life and you gain 2 life.",
            ),
            parent.text.lines(),
        )
        assertEquals(
            "Until end of turn, you may play a card exiled with Lobelia without paying its mana cost.",
            abilities.getValue(modal.childGrpIds.first()).text,
        )
        assertTrue(abilities.values.any { it.text.startsWith("When Lobelia enters, ") && it.modalChildGrpIds.isEmpty() })
    }

    @Test
    fun `ability markup mana and substitutions use one formatter`() {
        val memory = InMemoryCardRepository()
        val base = assertNotNull(cards.findByGrpId(assertNotNull(cards.findGrpIdByName("Lightning Bolt"))))
        memory.registerData(base.copy(grpId = 1, abilityIds = listOf(2 to 0)), "A Card")
        memory.registerAbilityLocalization(
            2,
            AbilityLocalization(
                text = "<b>CARDNAME</b>   {Cost}: Add {oWoU} and {o(Si)}.",
                manaCost = listOf(ManaColor.Generic to 2, ManaColor.Blue_afc9 to 1),
            ),
        )
        val card = memory.cardPresentation(1, true)
        assertEquals("{R}", card.manaCost)
        assertEquals("{2}{U}", card.abilities.getValue(2).manaCost)
        assertEquals("A Card {2}{U}: Add {W}{U} and {S}.", card.abilities.getValue(2).text)
        assertTrue(memory.cardPresentation(1).abilities.isEmpty())
    }
}
