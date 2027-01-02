package forge.web.browser.runtime

import kotlin.test.Test
import kotlin.test.assertEquals

class BrowserRuntimeConfigTest {
    @Test
    fun `a hero guest and an AI ally can share an Archenemy game`() {
        val config =
            BrowserRuntime.runtimeConfig(
                "heroes",
                "host",
                "ally",
                "commander-archenemy",
                people = setOf(1, 3),
                additionalDecks = listOf("guest", "boss"),
            )
        assertEquals("commander-archenemy", config.gameVariant)
        assertEquals(setOf(1, 3), config.people)
        assertEquals(2, config.additionalAiDecks.size)
    }

    @Test
    fun `a watched game keeps its format and a deck for every seat`() {
        for (extraSeats in 0..2) {
            val extra = List(extraSeats) { "deck ${it + 3}" }
            val config =
                BrowserRuntime.runtimeConfig(
                    "watched",
                    "deck 1",
                    "deck 2",
                    "commander",
                    people = emptySet(),
                    additionalDecks = extra,
                )

            assertEquals(emptySet(), config.people)
            assertEquals("commander", config.gameVariant)
            assertEquals(extraSeats, config.additionalAiDecks.size)
        }
        val constructed = BrowserRuntime.runtimeConfig("watched", "deck 1", "deck 2", "constructed", people = emptySet())
        assertEquals(null, constructed.gameVariant)
    }
}
