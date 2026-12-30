package forge.web.wasm.shim;
/** Static replacements for JDK methods TeaVM 0.17 lacks; calls are redirected here by ShimTransformer. */
public final class Shim {
    public static long maxMemory(Runtime r) { return 2L << 30; }
    public static java.nio.file.Path toPath(java.io.File f) { return java.nio.file.Paths.get(f.getPath()); }
    public static java.util.NavigableMap<?, ?> emptyNavigableMap() { return new java.util.TreeMap<>(); }
    /** Collections.rotate: TeaVM divides by the size of an empty list, where the JDK does nothing. Forge rotates the players left when an effect goes on after everyone has lost. */
    public static void rotate(java.util.List<?> list, int distance) { if (!list.isEmpty()) java.util.Collections.rotate(list, distance); }
    public static String getImplementationVersion(Package p) { return null; }
    public static boolean isAnonymousClass(Class<?> c) { String n = c.getName(); int i = n.lastIndexOf('$'); return i >= 0 && i + 1 < n.length() && Character.isDigit(n.charAt(i + 1)); }
    public static void stop(Thread t) { }
    /** A group a replacement string refers to: empty when it took no part in the match, as on the JDK. */
    public static String replacementGroup(java.util.regex.Matcher m, int group) { String s = m.group(group); return s != null ? s : ""; }

    /**
     * Method.invoke as the JDK defines it. TeaVM's lets an exception thrown by the invoked method escape unwrapped,
     * so a caller that catches InvocationTargetException misses it: Guava's EventBus then lets one subscriber's
     * exception end the game, where the JVM logs it and goes on.
     */
    public static Object invoke(java.lang.reflect.Method method, Object target, Object[] args)
            throws IllegalAccessException, java.lang.reflect.InvocationTargetException {
        try {
            return method.invoke(target, args);
        } catch (IllegalAccessException | IllegalArgumentException | java.lang.reflect.InvocationTargetException e) {
            throw e;
        } catch (Throwable thrown) {
            throw new java.lang.reflect.InvocationTargetException(thrown);
        }
    }

    /** How long the engine may hold the event loop before {@link #yieldToEventLoop} returns to it. */
    private static final long YIELD_AFTER_NANOS = 100_000_000L;
    private static long lastYield = System.nanoTime();

    /**
     * Thread.yield, made to reach the event loop. TeaVM's yield switches only on every 30th call, and only once
     * Date.now() is 100 ms past the thread's last switch, so a busy engine can hold the event loop far longer.
     * This one counts on the monotonic clock and suspends through a zero-length sleep, which always goes through
     * the event loop (a timer), so the worker answers heartbeats and reads commands while the engine thinks.
     */
    public static void yieldToEventLoop() {
        if (System.nanoTime() - lastYield < YIELD_AFTER_NANOS) {
            return;
        }
        try {
            Thread.sleep(0);
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt(); // a yield must not consume a pending interrupt
        }
        lastYield = System.nanoTime();
    }

    /** How often {@link #busy} may report: well inside the page's 60 s deadlines. */
    private static final long BUSY_EVERY_NANOS = 5_000_000_000L;
    private static long lastBusy = System.nanoTime();
    private static Runnable busyListener = () -> {};

    /** Receives the busy marks; the module's entry point sets it. */
    public static void onBusy(Runnable listener) { busyListener = listener; }

    /**
     * A probe the transformer puts at the start of the engine methods a long synchronous step keeps calling
     * (moving a card, the static-ability pass, the replacement scan). At most every 5 s it tells the host the
     * engine is busy, not hung: the worker cannot answer a heartbeat until the step ends, but it can post.
     */
    public static void busy() {
        long now = System.nanoTime();
        if (now - lastBusy < BUSY_EVERY_NANOS) {
            return;
        }
        lastBusy = now;
        busyListener.run();
    }

    /** Set by {@link #stallNextAiCheck}: how long the next AI deadline check sleeps, once. */
    private static long aiStallMs;

    /**
     * Makes the AI's next deadline check sleep this long, once. The parity gate's late-ai row uses it to make an
     * AI decision outlast Leyline's priority wait, so its updates arrive after the player's receive has returned.
     */
    public static void stallNextAiCheck(long ms) { aiStallMs = ms; }

    /** Forge's AI deadline check, which the AI calls often while it thinks: a yield point as well. */
    public static void aiCheck() {
        if (aiStallMs > 0) {
            long ms = aiStallMs;
            aiStallMs = 0;
            try {
                Thread.sleep(ms);
            } catch (InterruptedException interrupted) {
                Thread.currentThread().interrupt();
            }
        }
        yieldToEventLoop();
        forge.util.AITimeoutTracker.check();
    }
    /** TeaVM leaves a thread created without a name unnamed; the JDK names it, and Forge reads it (isGameThread). */
    public static String threadName(Thread t) { String n = t.getName(); return n != null ? n : "Thread-" + t.getId(); }
    /**
     * Waits, as the JDK does, until the thread ends or the time passes (0: no limit). Sleeping lets the other
     * cooperative threads run, so a game loop that was told to stop can reach its end while its owner waits.
     */
    public static void join(Thread t, long ms) throws InterruptedException {
        final long end = System.currentTimeMillis() + ms;
        while (t.isAlive() && t != Thread.currentThread()) {
            final long left = end - System.currentTimeMillis();
            if (ms > 0 && left <= 0) {
                return;
            }
            Thread.sleep(ms > 0 ? Math.min(left, 5) : 5);
        }
    }
    /** TeaVM's Files.readString uses BufferedReader.transferTo, which its class library lacks. */
    public static String readString(java.nio.file.Path p) throws java.io.IOException { return new String(java.nio.file.Files.readAllBytes(p), java.nio.charset.StandardCharsets.UTF_8); }
    public static java.util.Spliterator<?> emptySpliterator() { return java.util.Spliterators.spliterator(new Object[0], 0); }
    /** protobuf TextFormat surrogate checks: no Character.UnicodeBlock in TeaVM; null never equals a block. */
    public static Object unicodeBlockOf(char c) { return null; }
    public static <K> java.util.Set<K> newKeySet() { return java.util.Collections.newSetFromMap(new java.util.concurrent.ConcurrentHashMap<>()); }
    public static java.util.Map<String, String> getenv() { return java.util.Collections.emptyMap(); }
    public static Object unicodeBlockOfCp(int c) { return null; }
}
