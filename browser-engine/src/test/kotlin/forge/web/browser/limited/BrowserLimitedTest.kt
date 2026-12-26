package forge.web.browser.limited

import forge.card.MagicColor
import forge.deck.DeckSection
import forge.gamemodes.limited.LimitedPlayerAI
import forge.model.FModel
import forge.util.MyRandom
import forge.web.browser.catalog.BrowserCardIndex
import leyline.bridge.bootstrap.GameBootstrap
import java.util.Random
import kotlin.test.BeforeTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertNotEquals
import kotlin.test.assertSame
import kotlin.test.assertTrue

class BrowserLimitedTest {
    @BeforeTest
    fun initializeCards() {
        GameBootstrap.initializeCardDatabase(quiet = true, lazyCards = true)
    }

    /** Takes the first card of every pack and records each state on the way. */
    private fun draftAll(seed: Long): Pair<List<DraftState>, DraftResult> {
        val states = mutableListOf(BrowserLimited.draft("FDN", seed, emptyList()))
        while (!states.last().complete) {
            states += BrowserLimited.draft("FDN", seed, states.last().pool + states.last().pack.first())
        }
        return states to BrowserLimited.complete("FDN", seed, states.last().pool)
    }

    @Test
    fun `same seed and picks rebuild identical packs, pool and bot decks`() {
        val (states, result) = draftAll(7)
        val (again, replayed) = draftAll(7)

        assertEquals(states, again)
        assertEquals(result, replayed)
        assertEquals(42, states.last().pool.size)
        assertEquals(states.last().pool.sorted(), result.pool.sorted())
        assertEquals(listOf(0 to 0, 0 to 1), states.take(2).map { it.packNumber to it.pickNumber })
        assertEquals(1 to 0, states[14].packNumber to states[14].pickNumber)
        assertEquals(7, result.botDecks.size)
        result.botDecks.forEach { assertTrue(it.size >= 40, "bot deck has ${it.size} cards") }
        assertNotEquals(states.first().pack, BrowserLimited.draft("FDN", 8, emptyList()).pack)
    }

    @Test
    fun `mixed sets open in order and picks reset for shorter rounds`() {
        val sets = listOf("2ED", "ARN", "ATQ")
        val sizes = listOf(15, 8, 8)
        val seed = 37L
        val picks = mutableListOf<String>()
        for ((round, code) in sets.withIndex()) {
            val state = BrowserLimited.draft(sets.first(), seed, picks, sets)
            val edition = FModel.getMagicDb().editions.get(code)
            val names = edition.allCardsInSet.map { it.name() }.toSet()
            assertEquals(round, state.packNumber)
            assertEquals(0, state.pickNumber)
            assertEquals(sizes[round], state.pack.size)
            assertTrue(state.pack.all { it in names }, "Pack ${round + 1} uses $code")
            for (pick in 0 until sizes[round]) {
                val current = BrowserLimited.draft(sets.first(), seed, picks, sets)
                assertEquals(round, current.packNumber)
                assertEquals(pick, current.pickNumber)
                picks.add(current.pack.first())
            }
        }
        val end = BrowserLimited.draft(sets.first(), seed, picks, sets)
        assertTrue(end.complete)
        assertEquals(31, end.pool.size)
        assertEquals(2 to 7, end.packNumber to end.pickNumber)
        val result = BrowserLimited.complete(sets.first(), seed, picks, sets)
        assertEquals(picks.sorted(), result.pool.sorted())
        assertEquals(7, result.botDecks.size)
        assertTrue(result.botDecks.all { it.size == 40 })
        assertEquals(40, result.suggestedDeck.size)
    }

    @Test
    fun `restores the thread's generator`() {
        MyRandom.setRandom(Random(1))
        val previous = MyRandom.getRandom()
        BrowserLimited.sealed("FDN", 3)
        BrowserLimited.draft("FDN", 3, emptyList())
        assertSame(previous, MyRandom.getRandom())
        assertEquals(Random(1).nextInt(), previous.nextInt())
    }

    @Test
    fun `sealed pool is six seeded packs`() {
        val pool = BrowserLimited.sealed("fdn", 11).pool
        assertEquals(pool, BrowserLimited.sealed("FDN", 11).pool)
        assertTrue(pool.size >= 6 * 14, "sealed pool has ${pool.size} cards")
    }

    @Test
    fun `ranked editions from different decades can finish with a suggested deck`() {
        val sets = BrowserCardIndex.limitedSets()
        assertTrue(sets.size > 150)
        assertEquals(sets.map { it.date }.sortedDescending(), sets.map { it.date })
        for (code in listOf("MIR", "RAV", "ISD", "NEO")) {
            val set = sets.single { it.code == code }
            var state = BrowserLimited.draft(code, 37, emptyList())
            while (!state.complete) {
                val pick = requireNotNull(state.recommendation)
                assertTrue(pick in state.pack)
                state = BrowserLimited.draft(code, 37, state.pool + pick)
            }
            assertEquals(set.packSize * 3, state.pool.size, code)
            val result = BrowserLimited.complete(code, 37, state.pool)
            assertEquals(7, result.botDecks.size)
            assertTrue(result.botDecks.all { it.size == 40 })
            assertEquals(40, result.suggestedDeck.size)
            val pool = state.pool.toMutableList()
            result.suggestedDeck.forEach { assertTrue(it in MagicColor.Constant.BASIC_LANDS || pool.remove(it), it) }
        }
    }

    @Test
    fun `colorless pools build a playable deck for the player and bot`() {
        val card = requireNotNull(FModel.getMagicDb().commonCards.getCard("Juggernaut"))
        val pool = List(30) { card }
        val player = LimitedPlayerAI(1, null)
        player.deck.getOrCreate(DeckSection.Sideboard).add(card, pool.size)
        assertEquals("Add Lands to empty deck list!", assertFailsWith<RuntimeException> { player.buildDeck("FDN") }.message)
        for (deck in listOf(BrowserLimited.botDeck(player, "FDN"), BrowserLimited.suggestedDeck(pool, "FDN"))) {
            assertEquals(40, deck.size)
            assertTrue(deck.any { it in MagicColor.Constant.BASIC_LANDS })
            assertTrue(deck.count { it == card.name } in 1..pool.size)
            assertTrue(deck.all { it == card.name || it in MagicColor.Constant.BASIC_LANDS })
        }
    }

    @Test
    fun `rejects unknown sets and picks outside the pack`() {
        assertFailsWith<IllegalArgumentException> { BrowserLimited.sealed("XYZ", 1) }
        assertFailsWith<IllegalArgumentException> { BrowserLimited.draft("FDN", 1, listOf("Not A Card")) }
        assertFailsWith<IllegalArgumentException> { BrowserLimited.complete("FDN", 1, emptyList()) }
    }
}
