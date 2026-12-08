package forge.web.browser.runtime

import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/** Failure-time inspection never takes the match lock or waits for receive to finish. */
internal object BrowserDiagnostics {
    @Volatile private var receiving = false

    @Volatile private var startedAt: Long = 0

    fun <T> receive(block: () -> T): T {
        startedAt = System.nanoTime()
        receiving = true
        try {
            return block()
        } finally {
            receiving = false
        }
    }

    fun snapshot(): String {
        val phase = BrowserRuntime.receiveDiagnostic()
        val runtime = Runtime.getRuntime()
        return buildJsonObject {
            put("runtime", "available")
            if (phase != null) {
                put("receivePhase", phase.phase.name)
                put("phaseElapsedMs", phase.elapsedMs)
            }
            if (receiving) put("receiveElapsedMs", (System.nanoTime() - startedAt).coerceAtLeast(0) / 1_000_000)
            val measured = BrowserRuntime.heapMeasurable
            put("heapUsed", if (measured) runtime.totalMemory() - runtime.freeMemory() else null)
            put("heapTotal", if (measured) runtime.totalMemory() else null)
            put("heapMax", if (measured) runtime.maxMemory() else null)
        }.toString()
    }
}
