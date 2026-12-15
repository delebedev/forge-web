package forge.web.browser.runtime;

import java.util.function.BiConsumer;

/**
 * Where the engine's events and frames go: the Wasm module's listeners, the parity recorder's, or standard output on
 * a plain JVM (the build's catalog tools).
 */
public final class BrowserCallbacks {
    private BrowserCallbacks() {}

    private static volatile BiConsumer<String, String> listener = (event, data) -> System.out.println(event + " " + data);

    @FunctionalInterface
    public interface FrameListener {
        void accept(String matchId, int seat, byte[] bytes);
    }

    private static volatile FrameListener frames = (matchId, seat, bytes) -> {};

    /** [events] receives every event but frames; [frameListener] receives each frame's match id, seat and bytes. */
    public static void listen(BiConsumer<String, String> events, FrameListener frameListener) {
        listener = events;
        frames = frameListener;
    }

    public static void emit(String event, String data) {
        listener.accept(event, data);
    }

    public static void frame(String matchId, int seat, byte[] bytes) {
        frames.accept(matchId, seat, bytes);
    }
}
