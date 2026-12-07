package org.tinylog;
/** Stub replacing tinylog in the Wasm module. */
public final class Logger {
    public static TaggedLogger tag(String t) { return new TaggedLogger(); }
    public static void trace(Object m) { Sink.log("TRACE", String.valueOf(m)); }
    public static void trace(String m) { Sink.log("TRACE", m); }
    public static void trace(java.util.function.Supplier<?> m) { Sink.log("TRACE", String.valueOf(m.get())); }
    public static void trace(String m, Object... a) { Sink.log("TRACE", Sink.fmt(m, a)); }
    public static void trace(String m, java.util.function.Supplier<?>... a) { Sink.log("TRACE", m); }
    public static void trace(Throwable t) { Sink.log("TRACE", String.valueOf(t)); }
    public static void trace(Throwable t, String m) { Sink.log("TRACE", m + ": " + t); }
    public static void trace(Throwable t, String m, Object... a) { Sink.log("TRACE", Sink.fmt(m, a) + ": " + t); }
    public static boolean isTraceEnabled() { return Sink.enabled("TRACE"); }
    public static void debug(Object m) { Sink.log("DEBUG", String.valueOf(m)); }
    public static void debug(String m) { Sink.log("DEBUG", m); }
    public static void debug(java.util.function.Supplier<?> m) { Sink.log("DEBUG", String.valueOf(m.get())); }
    public static void debug(String m, Object... a) { Sink.log("DEBUG", Sink.fmt(m, a)); }
    public static void debug(String m, java.util.function.Supplier<?>... a) { Sink.log("DEBUG", m); }
    public static void debug(Throwable t) { Sink.log("DEBUG", String.valueOf(t)); }
    public static void debug(Throwable t, String m) { Sink.log("DEBUG", m + ": " + t); }
    public static void debug(Throwable t, String m, Object... a) { Sink.log("DEBUG", Sink.fmt(m, a) + ": " + t); }
    public static boolean isDebugEnabled() { return Sink.enabled("DEBUG"); }
    public static void info(Object m) { Sink.log("INFO", String.valueOf(m)); }
    public static void info(String m) { Sink.log("INFO", m); }
    public static void info(java.util.function.Supplier<?> m) { Sink.log("INFO", String.valueOf(m.get())); }
    public static void info(String m, Object... a) { Sink.log("INFO", Sink.fmt(m, a)); }
    public static void info(String m, java.util.function.Supplier<?>... a) { Sink.log("INFO", m); }
    public static void info(Throwable t) { Sink.log("INFO", String.valueOf(t)); }
    public static void info(Throwable t, String m) { Sink.log("INFO", m + ": " + t); }
    public static void info(Throwable t, String m, Object... a) { Sink.log("INFO", Sink.fmt(m, a) + ": " + t); }
    public static boolean isInfoEnabled() { return Sink.enabled("INFO"); }
    public static void warn(Object m) { Sink.log("WARN", String.valueOf(m)); }
    public static void warn(String m) { Sink.log("WARN", m); }
    public static void warn(java.util.function.Supplier<?> m) { Sink.log("WARN", String.valueOf(m.get())); }
    public static void warn(String m, Object... a) { Sink.log("WARN", Sink.fmt(m, a)); }
    public static void warn(String m, java.util.function.Supplier<?>... a) { Sink.log("WARN", m); }
    public static void warn(Throwable t) { Sink.log("WARN", String.valueOf(t)); }
    public static void warn(Throwable t, String m) { Sink.log("WARN", m + ": " + t); }
    public static void warn(Throwable t, String m, Object... a) { Sink.log("WARN", Sink.fmt(m, a) + ": " + t); }
    public static boolean isWarnEnabled() { return Sink.enabled("WARN"); }
    public static void error(Object m) { Sink.log("ERROR", String.valueOf(m)); }
    public static void error(String m) { Sink.log("ERROR", m); }
    public static void error(java.util.function.Supplier<?> m) { Sink.log("ERROR", String.valueOf(m.get())); }
    public static void error(String m, Object... a) { Sink.log("ERROR", Sink.fmt(m, a)); }
    public static void error(String m, java.util.function.Supplier<?>... a) { Sink.log("ERROR", m); }
    public static void error(Throwable t) { Sink.log("ERROR", String.valueOf(t)); }
    public static void error(Throwable t, String m) { Sink.log("ERROR", m + ": " + t); }
    public static void error(Throwable t, String m, Object... a) { Sink.log("ERROR", Sink.fmt(m, a) + ": " + t); }
    public static boolean isErrorEnabled() { return Sink.enabled("ERROR"); }
}
