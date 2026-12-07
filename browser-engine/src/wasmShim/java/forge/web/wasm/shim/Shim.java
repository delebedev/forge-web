package forge.web.wasm.shim;
/** Static replacements for JDK methods TeaVM 0.17 lacks; calls are redirected here by ShimTransformer. */
public final class Shim {
    public static long maxMemory(Runtime r) { return 2L << 30; }
    public static java.nio.file.Path toPath(java.io.File f) { return java.nio.file.Paths.get(f.getPath()); }
    public static java.util.NavigableMap<?, ?> emptyNavigableMap() { return new java.util.TreeMap<>(); }
    public static String getImplementationVersion(Package p) { return null; }
    public static boolean isAnonymousClass(Class<?> c) { String n = c.getName(); int i = n.lastIndexOf('$'); return i >= 0 && i + 1 < n.length() && Character.isDigit(n.charAt(i + 1)); }
    public static void stop(Thread t) { }
    /** Futures run inline, so a timed-out evaluation thread never exists to wait for. */
    public static void join(Thread t, long ms) { }
    /** TeaVM's Files.readString uses BufferedReader.transferTo, which its class library lacks. */
    public static String readString(java.nio.file.Path p) throws java.io.IOException { return new String(java.nio.file.Files.readAllBytes(p), java.nio.charset.StandardCharsets.UTF_8); }
    public static java.util.Spliterator<?> emptySpliterator() { return java.util.Spliterators.spliterator(new Object[0], 0); }
    /** protobuf TextFormat surrogate checks: no Character.UnicodeBlock in TeaVM; null never equals a block. */
    public static Object unicodeBlockOf(char c) { return null; }
    public static <K> java.util.Set<K> newKeySet() { return java.util.Collections.newSetFromMap(new java.util.concurrent.ConcurrentHashMap<>()); }
    public static java.util.Map<String, String> getenv() { return java.util.Collections.emptyMap(); }
    public static Object unicodeBlockOfCp(int c) { return null; }
}
