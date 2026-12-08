package forge.web.browser.runtime;

import java.util.function.BiConsumer;

/**
 * The parity recorder's replacement for the main source set's natives of the same name: events go to one listener, as the
 * Wasm module's do. It comes before the main source set on the recorder's class path.
 */
public final class BrowserCallbacks {
    private BrowserCallbacks() {}

    private static volatile BiConsumer<String, String> listener = (event, data) -> {};

    public static void listen(BiConsumer<String, String> value) {
        listener = value;
    }

    public static void awaitFailureDiagnostic() throws InterruptedException {
        Object parked = new Object();
        synchronized (parked) {
            while (true) {
                parked.wait();
            }
        }
    }

    public static void emit(String event, String data) {
        listener.accept(event, data);
    }
}
