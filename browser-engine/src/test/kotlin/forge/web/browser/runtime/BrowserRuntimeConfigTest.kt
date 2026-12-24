package forge.web.browser.runtime

import kotlin.test.Test
import kotlin.test.assertEquals

class BrowserRuntimeConfigTest {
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
