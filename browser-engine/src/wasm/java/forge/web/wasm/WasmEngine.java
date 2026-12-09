package forge.web.wasm;

import forge.web.browser.runtime.BrowserCallbacks;
import forge.web.browser.runtime.BrowserRuntime;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.util.concurrent.Callable;
import org.teavm.jso.JSExport;
import org.teavm.jso.JSFunctor;
import org.teavm.jso.JSObject;
import org.teavm.jso.core.JSPromise;
import org.teavm.jso.core.JSString;

/**
 * The WasmGC module's exports: {@code BrowserRuntime}'s facade methods, each returning a promise, plus file and listener
 * plumbing, and the parity gate's {@code semanticsCanary}, {@code monitorCanary} and {@code stallNextAiCheck}.
 * See browser-engine/README.md, "Wasm module interface".
 */
public final class WasmEngine {
    private WasmEngine() {}

    /** Receives every engine event but frames; both arguments are strings. */
    @JSFunctor
    public interface Listener extends JSObject {
        void accept(String event, String data);
    }

    /** Receives each frame: its match id and its bytes, a fresh Int8Array. */
    @JSFunctor
    public interface FrameListener extends JSObject {
        void accept(String matchId, byte[] bytes);
    }

    private static Listener listener;
    private static FrameListener frameListener;

    public static void main(String[] args) {
        // The JS engine owns the heap; TeaVM's Runtime figures are constants.
        BrowserRuntime.heapMeasurable = false;
        BrowserCallbacks.listen(WasmEngine::emit, WasmEngine::frame);
        // Posted at once, also in the middle of a long step, so the page tells a busy engine from a hung one.
        forge.web.wasm.shim.Shim.onBusy(() -> emit("busy", ""));
    }

    private static void emit(String event, String data) {
        Listener target = listener;
        if (target != null) {
            target.accept(event, data);
        }
    }

    /** Each frame yields (Shim.yieldToEventLoop) so the worker answers heartbeats. */
    private static void frame(String matchId, byte[] bytes) {
        FrameListener target = frameListener;
        if (target != null) {
            target.accept(matchId, bytes);
        }
        Thread.yield();
    }

    @JSExport
    public static void setListener(Listener events, FrameListener frames) {
        listener = events;
        frameListener = frames;
    }

    /**
     * Writes a file whose bytes arrive as a string of one char per byte (0 to 255). A string enters the
     * module in one bulk copy through the JS string builtins; a typed array crosses one element at a time,
     * which cost about 3.6 s per 16 MB in Firefox.
     */
    @JSExport
    public static void addFile(String path, String bytes) {
        File file = new File(path);
        File parent = file.getParentFile();
        if (parent != null) {
            parent.mkdirs();
        }
        byte[] chunk = new byte[65536];
        try (FileOutputStream out = new FileOutputStream(file)) {
            for (int offset = 0; offset < bytes.length(); offset += chunk.length) {
                int length = Math.min(chunk.length, bytes.length() - offset);
                for (int i = 0; i < length; i++) {
                    chunk[i] = (byte) bytes.charAt(offset + i);
                }
                out.write(chunk, 0, length);
            }
        } catch (IOException error) {
            throw new UncheckedIOException(error);
        }
    }

    @JSExport
    public static void removeFile(String path) {
        new File(path).delete();
    }

    /** Java exception semantics as this module implements them; the parity gate compares it with the JVM's. */
    @JSExport
    public static String semanticsCanary() {
        return forge.web.browser.runtime.SemanticsCanary.report();
    }

    /** Monitor hand-off between threads as this module implements it; the parity gate compares it with the JVM's. */
    @JSExport
    public static JSPromise<JSString> monitorCanary() {
        return async(forge.web.browser.runtime.MonitorCanary::report);
    }

    /** For the parity gate's late-ai row: the AI's next deadline check sleeps this long, once. */
    @JSExport
    public static void stallNextAiCheck(int ms) {
        forge.web.wasm.shim.Shim.stallNextAiCheck(ms);
    }

    @JSExport
    public static String failureDiagnostic() {
        return BrowserRuntime.failureDiagnostic();
    }

    private static JSPromise<JSString> async(Callable<String> command) {
        return JSPromise.callAsync(() -> JSString.valueOf(command.call()));
    }

    @JSExport
    public static JSPromise<JSString> initialize(
            String archive, String destination, String index, String sha256, boolean lazy, String cardNames) {
        return async(() -> BrowserRuntime.initialize(archive, destination, index, sha256, lazy, cardNames));
    }

    @JSExport
    public static JSPromise<JSString> start(
            String deck1, String deck2, int seed, String matchId, String gameType, String puzzleId, String puzzleText,
            int aiTimeoutSeconds) {
        return async(() -> BrowserRuntime.start(deck1, deck2, seed, matchId, gameType, puzzleId, puzzleText, aiTimeoutSeconds));
    }

    /** The payload arrives as an Int8Array; TeaVM copies any other typed array one element at a time. */
    @JSExport
    public static JSPromise<JSString> receive(byte[] payload) {
        return async(() -> BrowserRuntime.receive(payload));
    }

    @JSExport
    public static JSPromise<JSString> receiveSilently(byte[] payload) {
        return async(() -> BrowserRuntime.receiveSilently(payload));
    }

    @JSExport
    public static JSPromise<JSString> metadata(String ids) {
        return async(() -> BrowserRuntime.metadata(ids));
    }

    @JSExport
    public static JSPromise<JSString> decklist(String text, String gameType, boolean importing) {
        return async(() -> BrowserRuntime.decklist(text, gameType, importing));
    }

    @JSExport
    public static JSPromise<JSString> validatePuzzle(String text) {
        return async(() -> BrowserRuntime.validatePuzzle(text));
    }

    @JSExport
    public static JSPromise<JSString> draft(String request) {
        return async(() -> BrowserRuntime.draft(request));
    }

    @JSExport
    public static JSPromise<JSString> draftComplete(String request) {
        return async(() -> BrowserRuntime.draftComplete(request));
    }

    @JSExport
    public static JSPromise<JSString> sealed(String request) {
        return async(() -> BrowserRuntime.sealed(request));
    }

    @JSExport
    public static JSPromise<JSString> advice() {
        return async(BrowserRuntime::advice);
    }

    @JSExport
    public static JSPromise<JSString> close() {
        return async(BrowserRuntime::close);
    }

    @JSExport
    public static JSPromise<JSString> memory() {
        return async(BrowserRuntime::memory);
    }
}
