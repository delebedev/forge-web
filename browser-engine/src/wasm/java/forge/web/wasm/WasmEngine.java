package forge.web.wasm;

import forge.web.browser.runtime.BrowserCallbacks;
import forge.web.browser.runtime.BrowserRuntime;
import forge.web.wasm.shim.HeapImage;
import java.io.ByteArrayInputStream;
import java.io.File;
import java.util.Arrays;
import java.util.concurrent.Callable;
import org.teavm.jso.JSExport;
import org.teavm.jso.JSFunctor;
import org.teavm.jso.JSObject;
import org.teavm.jso.core.JSPromise;
import org.teavm.jso.core.JSString;

/**
 * The WasmGC module's exports: {@code BrowserRuntime}'s facade methods, each returning a promise, plus file and listener
 * plumbing, and the parity gate's {@code semanticsCanary}, {@code monitorCanary}, {@code stallNextAiCheck} and {@code scaleAiClock}.
 * See browser-engine/README.md, "Wasm module interface".
 */
public final class WasmEngine {
    private WasmEngine() {}

    /** Receives every engine event but frames; both arguments are strings. */
    @JSFunctor
    public interface Listener extends JSObject {
        void accept(String event, String data);
    }

    /** Receives each frame: its match id, seat and bytes, a fresh Int8Array. */
    @JSFunctor
    public interface FrameListener extends JSObject {
        void accept(String matchId, int seat, byte[] bytes);
    }

    @JSFunctor
    public interface PrintingLookup extends JSObject {
        int slot(String name, String setCode, String collectorNumber);
    }

    @JSExport
    public static void setPrintingLookup(PrintingLookup lookup) {
        printingLookup = lookup;
        BrowserRuntime.setPrintingLookup(WasmEngine::printingSlot);
    }

    private static int printingSlot(String name, String setCode, String collectorNumber) {
        return printingLookup.slot(name, setCode, collectorNumber);
    }

    // The host's callbacks stay in statics: a heap image cannot copy an object that holds one.
    private static PrintingLookup printingLookup;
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
    private static void frame(String matchId, int seat, byte[] bytes) {
        FrameListener target = frameListener;
        if (target != null) {
            target.accept(matchId, seat, bytes);
        }
        Thread.yield();
    }

    @JSExport
    public static void setListener(Listener events, FrameListener frames) {
        listener = events;
        frameListener = frames;
    }

    /**
     * Writes a file. The bytes arrive as an Int8Array, which TeaVM copies into the array in bulk; any other
     * typed array is copied one element at a time, which cost about 3.6 s per 16 MB in Firefox.
     * {@link BrowserRuntime#writeFile} sizes the file exactly.
     */
    @JSExport
    public static void addFile(String path, byte[] bytes) {
        BrowserRuntime.writeFile(new File(path), bytes.length, new ByteArrayInputStream(bytes));
    }

    @JSExport
    public static void removeFile(String path) {
        new File(path).delete();
    }

    @JSFunctor
    public interface ImageWriter extends JSObject {
        void write(int stream, byte[] bytes);
    }

    @JSFunctor
    public interface ImageReader extends JSObject {
        byte[] read(int stream);
    }

    /** Call before {@link #initialize} in an instance that will save or load an image: every one must start alike. */
    @JSExport
    public static void holdClock() {
        HeapImage.holdClock();
    }

    /** Call after {@link #initialize}: images hold what changed since. Answers the starting point's check value. */
    @JSExport
    public static String keepImageBase() {
        return Long.toHexString(HeapImage.keepBase());
    }

    /**
     * Copies the whole engine, its parked game thread included, for {@link #loadImage} in a fresh instance of this same
     * module. Only between commands, when nothing runs. Answers the object count; throws, with the engine unharmed,
     * when something cannot be copied. See {@link HeapImage}.
     */
    @JSExport
    public static int saveImage(ImageWriter target) {
        return HeapImage.save(new HeapImage.Channel() {
            @Override
            public void write(int stream, byte[] bytes, int length) {
                target.write(stream, Arrays.copyOf(bytes, length));
            }

            @Override
            public byte[] read(int stream) {
                return null;
            }
        });
    }

    /** After {@link #saveImage} threw: a Wasm trap leaves the engine unusable until this. */
    @JSExport
    public static void endSaveImage() {
        HeapImage.putBack();
    }

    /** Replaces everything in this instance with the copy. After a throw the instance is unusable. */
    @JSExport
    public static int loadImage(ImageReader source) {
        return HeapImage.load(new HeapImage.Channel() {
            @Override
            public void write(int stream, byte[] bytes, int length) {}

            @Override
            public byte[] read(int stream) {
                return source.read(stream);
            }
        });
    }

    /** How many objects of a class the last save met, by its number in the build's heap-image.tsv; -1 past the end. */
    @JSExport
    public static int savedObjects(int cls) {
        return HeapImage.savedCount(cls);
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

    /**
     * For the AI replay check: runs the AI's clock {@code factor} times as fast, as on a device that much slower; 1 is
     * real time. Every AI time read goes through that clock, so a replay that still reads it decides otherwise.
     */
    @JSExport
    public static void scaleAiClock(int factor) {
        forge.util.AITimeoutTracker.scaleClock(factor);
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
            int aiTimeoutSeconds, String people, boolean replayAiCuts, String aiCuts, String additionalDecks) {
        return async(() -> BrowserRuntime.start(
                deck1, deck2, seed, matchId, gameType, puzzleId, puzzleText, aiTimeoutSeconds, people, replayAiCuts, aiCuts,
                additionalDecks));
    }

    @JSExport
    public static JSPromise<JSString> replayAiCuts(String aiCuts) {
        return async(() -> BrowserRuntime.replayAiCuts(aiCuts));
    }

    @JSExport
    public static JSPromise<JSString> liveAiClock() {
        return async(BrowserRuntime::liveAiClock);
    }

    @JSExport
    public static JSPromise<JSString> randomPosition() {
        return async(BrowserRuntime::randomPosition);
    }

    /** The payload arrives as an Int8Array; TeaVM copies any other typed array one element at a time. */
    @JSExport
    public static JSPromise<JSString> receive(byte[] payload, int seat) {
        return async(() -> BrowserRuntime.receive(payload, seat));
    }

    @JSExport
    public static JSPromise<JSString> receiveSilently(byte[] payload) {
        return async(() -> BrowserRuntime.receiveSilently(payload));
    }

    @JSExport
    public static JSPromise<JSString> detachSeat(int seat) {
        return async(() -> BrowserRuntime.detachSeat(seat));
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
    public static JSPromise<JSString> draftPod(String request) {
        return async(() -> BrowserRuntime.draftPod(request));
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
    public static JSPromise<JSString> advice(int seat) {
        return async(() -> BrowserRuntime.advice(seat));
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
