package forge.web.wasm;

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
import org.teavm.jso.typedarrays.Int8Array;

/**
 * The WasmGC module's exports: the CheerpJ facade's methods, each returning a promise, plus file and listener
 * plumbing. See browser-engine/README.md, "Wasm module interface".
 */
public final class WasmEngine {
    private WasmEngine() {}

    /** Receives every engine event; both arguments are strings. */
    @JSFunctor
    public interface Listener extends JSObject {
        void accept(String event, String data);
    }

    private static Listener listener;

    public static void main(String[] args) {
        // Exports work once the runtime has started; there is nothing else to set up.
    }

    /** Called by the Wasm build's BrowserCallbacks. Frames yield so the worker can answer heartbeats. */
    public static void emit(String event, String data) {
        Listener target = listener;
        if (target != null) {
            target.accept(event, data);
        }
        if ("frame".equals(event)) {
            Thread.yield();
        }
    }

    @JSExport
    public static void setListener(Listener value) {
        listener = value;
    }

    @JSExport
    public static void addFile(String path, Int8Array bytes) {
        File file = new File(path);
        File parent = file.getParentFile();
        if (parent != null) {
            parent.mkdirs();
        }
        // One bulk copy; reading element by element crosses into JS once per byte.
        byte[] copy = bytes.copyToJavaArray();
        try (FileOutputStream out = new FileOutputStream(file)) {
            out.write(copy);
        } catch (IOException error) {
            throw new UncheckedIOException(error);
        }
    }

    @JSExport
    public static void removeFile(String path) {
        new File(path).delete();
    }

    @JSExport
    public static String failureDiagnostic() {
        return BrowserRuntime.failureDiagnostic();
    }

    private static JSPromise<JSString> async(Callable<String> command) {
        return JSPromise.callAsync(() -> JSString.valueOf(command.call()));
    }

    @JSExport
    public static JSPromise<JSString> initialize(String archive, String destination) {
        return async(() -> BrowserRuntime.initialize(archive, destination));
    }

    @JSExport
    public static JSPromise<JSString> initializeIndexed(String archive, String destination, String index, String sha256, boolean lazy) {
        return async(() -> BrowserRuntime.initializeIndexed(archive, destination, index, sha256, lazy));
    }

    @JSExport
    public static JSPromise<JSString> initializeWithCardNames(
            String archive, String destination, String index, String sha256, boolean lazy, String cardNames) {
        return async(() -> BrowserRuntime.initializeWithCardNames(archive, destination, index, sha256, lazy, cardNames));
    }

    @JSExport
    public static JSPromise<JSString> start(
            String deck1, String deck2, int seed, String matchId, String gameType, String puzzleId, String puzzleText,
            int aiTimeoutSeconds) {
        return async(() -> BrowserRuntime.startWithAiLimit(deck1, deck2, seed, matchId, gameType, puzzleId, puzzleText, aiTimeoutSeconds));
    }

    @JSExport
    public static JSPromise<JSString> receive(String payload) {
        return async(() -> BrowserRuntime.receive(payload));
    }

    @JSExport
    public static JSPromise<JSString> receiveSilently(String payload) {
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

    /**
     * The JS engine owns a WasmGC module's heap, and the module cannot measure it; TeaVM's Runtime reports
     * constants. The heap fields are null, so the host measures memory itself.
     */
    @JSExport
    public static JSPromise<JSString> memory() {
        return async(() -> {
            forge.StaticData data = forge.StaticData.instance();
            int loadedCards = data == null ? 0 : data.getCommonCards().getUniqueCards().size();
            return "{\"heapUsed\":null,\"heapTotal\":null,\"heapMax\":null,\"loadedCards\":" + loadedCards + "}";
        });
    }
}
