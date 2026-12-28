package forge.web.browser.limited

import leyline.bridge.bootstrap.GameBootstrap
import kotlin.test.BeforeTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertTrue

class DraftPodTest {
    @BeforeTest
    fun setup() {
        GameBootstrap.initializeCardDatabase(quiet = true, lazyCards = true)
    }

    private val start = PodRequest("test", List(3) { "FDN" }, 37, listOf(2, 6), emptyList())

    private fun PodView.first() = PodPick(seat, turn, requireNotNull(packId), 0, pack.first(), false)

    @Test
    fun `any position can be a bot and an acknowledged pick waits across a restore`() {
        for (offset in 0..7) {
            val seats = start.humans.map { (it + offset) % 8 }
            val request = start.copy(humans = seats)
            val views = DraftPod.replay(request)
            assertEquals(seats, views.map { it.seat })
            val first = views.first().first().copy(sideboard = true)
            val partial = request.copy(picks = listOf(first))
            val waiting = DraftPod.replay(partial)
            assertEquals(views.last(), waiting.last())
            assertEquals(listOf(first.card), waiting.first().sidePicks)
            assertEquals(waiting.first().pool, waiting.first().sidePicks)
            assertTrue(waiting.first().pack.isEmpty())
            val second = views.last().first()
            val advanced = DraftPod.replay(request.copy(picks = listOf(first, second)))
            assertEquals(advanced, DraftPod.replay(request.copy(picks = listOf(second, first))))
            assertTrue(advanced.all { it.pick == 1 && it.pack.size == 13 })
        }
    }

    @Test
    fun `all table sizes can finish with stable pools across reversed pick order`() {
        for (count in 2..8) {
            val seats = listOf(2, 6, 1, 7, 4, 5, 3, 0).take(count)
            var request = start.copy(humans = seats)
            var reversed = request
            var views = DraftPod.replay(request)
            repeat(42) {
                val picks = views.map { it.first() }
                request = request.copy(picks = request.picks + picks)
                reversed = reversed.copy(picks = reversed.picks + picks.reversed())
                views = DraftPod.replay(request)
            }
            assertEquals(views, DraftPod.replay(reversed))
            assertTrue(views.all { it.complete && it.pool.size == 42 })
        }
    }

    @Test
    fun `replay rejects out of turn or modified offers`() {
        val views = DraftPod.replay(start)
        val a = views.first().first()
        val b = views.last().first()
        for (bad in listOf(a.copy(seat = 0), a.copy(slot = -1), a.copy(card = ""), a.copy(packId = b.packId))) {
            assertFailsWith<IllegalArgumentException> { DraftPod.replay(start.copy(picks = listOf(bad))) }
        }
        for (bad in listOf(listOf(a, a), listOf(a, b, a))) {
            assertFailsWith<IllegalArgumentException> { DraftPod.replay(start.copy(picks = bad)) }
        }
    }

    @Test
    fun `a late duplicate pick leaves every other slot in order`() {
        val request = start.copy(seed = 1, humans = (0..7).toList())
        val offered = DraftPod.replay(request)
        val view = offered[1]
        val slot = 6
        val card = view.pack[slot]
        assertEquals("Felidar Savior", card)
        assertEquals(card, view.pack[3])
        assertTrue(view.pack[4] != card)
        val chosen = view.first().copy(slot = slot, card = card)
        val picks = offered.map { if (it.seat == view.seat) chosen else it.first() }
        val next = DraftPod.replay(request.copy(picks = picks))
        assertEquals(listOf(card), next[1].pool)
        val recipient = next[2]
        assertEquals(view.packId, recipient.packId)
        assertEquals(view.pack.toMutableList().apply { removeAt(slot) }, recipient.pack)
    }

    @Test
    fun `three mixed rounds pass the exact remainder and reverse direction twice`() {
        var request = start.copy(packSets = listOf("2ED", "ARN", "ATQ"), humans = (0..7).toList())
        var views = DraftPod.replay(request)
        for ((round, size) in listOf(15, 8, 8).withIndex()) {
            for (pick in 0 until size) {
                for (view in views) {
                    assertEquals(round, view.round)
                    assertEquals(pick, view.pick)
                    assertEquals(size - pick, view.pack.size, "round $round pick $pick seat ${view.seat}")
                }
                request = request.copy(picks = request.picks + views.map { it.first() })
                val next = DraftPod.replay(request)
                for (view in views) {
                    assertEquals(view.pool + view.pack.first(), next[view.seat].pool)
                    if (pick + 1 == size) continue
                    val recipient = next[(view.seat + if (round == 1) 7 else 1) % 8]
                    assertEquals(view.packId, recipient.packId)
                    assertEquals(view.pack.drop(1), recipient.pack)
                }
                views = next
            }
        }
        assertTrue(views.all { it.complete && it.pack.isEmpty() && it.pool.size == 31 })
    }
}
