package forge.web.browser.runtime;

import forge.web.wasm.WasmEngine;

/**
 * The Wasm build's replacement for the main source set's natives of the same name; it comes before the main
 * source set on the module's class path. Diagnostics are read synchronously through
 * WasmEngine.failureDiagnostic, so the parked diagnostic thread never wakes.
 */
public final class BrowserCallbacks {
    private BrowserCallbacks() {}

    private static final Object PARKED = new Object();

    public static void awaitFailureDiagnostic() throws InterruptedException {
        synchronized (PARKED) {
            while (true) {
                PARKED.wait();
            }
        }
    }

    public static void emit(String event, String data) {
        WasmEngine.emit(event, data);
    }
}
