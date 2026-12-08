package forge.web.browser.runtime;

import java.util.function.BiConsumer;

/**
 * Where the engine's events go: the Wasm module's listener, the parity recorder's, or standard output on a plain JVM
 * (the build's catalog tools).
 */
public final class BrowserCallbacks {
    private BrowserCallbacks() {}

    private static volatile BiConsumer<String, String> listener = (event, data) -> System.out.println(event + " " + data);

    public static void listen(BiConsumer<String, String> value) {
        listener = value;
    }

    public static void emit(String event, String data) {
        listener.accept(event, data);
    }
}
