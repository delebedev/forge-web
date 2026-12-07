package org.tinylog;
public final class TaggedLogger {
    public void trace(Object m) { Sink.log("TRACE", String.valueOf(m)); }
    public void trace(String m) { Sink.log("TRACE", m); }
    public void trace(java.util.function.Supplier<?> m) { Sink.log("TRACE", String.valueOf(m.get())); }
    public void trace(String m, Object... a) { Sink.log("TRACE", Sink.fmt(m, a)); }
    public void trace(String m, java.util.function.Supplier<?>... a) { Sink.log("TRACE", m); }
    public void trace(Throwable t) { Sink.log("TRACE", String.valueOf(t)); }
    public void trace(Throwable t, String m) { Sink.log("TRACE", m + ": " + t); }
    public void trace(Throwable t, String m, Object... a) { Sink.log("TRACE", Sink.fmt(m, a) + ": " + t); }
    public boolean isTraceEnabled() { return Sink.enabled("TRACE"); }
    public void debug(Object m) { Sink.log("DEBUG", String.valueOf(m)); }
    public void debug(String m) { Sink.log("DEBUG", m); }
    public void debug(java.util.function.Supplier<?> m) { Sink.log("DEBUG", String.valueOf(m.get())); }
    public void debug(String m, Object... a) { Sink.log("DEBUG", Sink.fmt(m, a)); }
    public void debug(String m, java.util.function.Supplier<?>... a) { Sink.log("DEBUG", m); }
    public void debug(Throwable t) { Sink.log("DEBUG", String.valueOf(t)); }
    public void debug(Throwable t, String m) { Sink.log("DEBUG", m + ": " + t); }
    public void debug(Throwable t, String m, Object... a) { Sink.log("DEBUG", Sink.fmt(m, a) + ": " + t); }
    public boolean isDebugEnabled() { return Sink.enabled("DEBUG"); }
    public void info(Object m) { Sink.log("INFO", String.valueOf(m)); }
    public void info(String m) { Sink.log("INFO", m); }
    public void info(java.util.function.Supplier<?> m) { Sink.log("INFO", String.valueOf(m.get())); }
    public void info(String m, Object... a) { Sink.log("INFO", Sink.fmt(m, a)); }
    public void info(String m, java.util.function.Supplier<?>... a) { Sink.log("INFO", m); }
    public void info(Throwable t) { Sink.log("INFO", String.valueOf(t)); }
    public void info(Throwable t, String m) { Sink.log("INFO", m + ": " + t); }
    public void info(Throwable t, String m, Object... a) { Sink.log("INFO", Sink.fmt(m, a) + ": " + t); }
    public boolean isInfoEnabled() { return Sink.enabled("INFO"); }
    public void warn(Object m) { Sink.log("WARN", String.valueOf(m)); }
    public void warn(String m) { Sink.log("WARN", m); }
    public void warn(java.util.function.Supplier<?> m) { Sink.log("WARN", String.valueOf(m.get())); }
    public void warn(String m, Object... a) { Sink.log("WARN", Sink.fmt(m, a)); }
    public void warn(String m, java.util.function.Supplier<?>... a) { Sink.log("WARN", m); }
    public void warn(Throwable t) { Sink.log("WARN", String.valueOf(t)); }
    public void warn(Throwable t, String m) { Sink.log("WARN", m + ": " + t); }
    public void warn(Throwable t, String m, Object... a) { Sink.log("WARN", Sink.fmt(m, a) + ": " + t); }
    public boolean isWarnEnabled() { return Sink.enabled("WARN"); }
    public void error(Object m) { Sink.log("ERROR", String.valueOf(m)); }
    public void error(String m) { Sink.log("ERROR", m); }
    public void error(java.util.function.Supplier<?> m) { Sink.log("ERROR", String.valueOf(m.get())); }
    public void error(String m, Object... a) { Sink.log("ERROR", Sink.fmt(m, a)); }
    public void error(String m, java.util.function.Supplier<?>... a) { Sink.log("ERROR", m); }
    public void error(Throwable t) { Sink.log("ERROR", String.valueOf(t)); }
    public void error(Throwable t, String m) { Sink.log("ERROR", m + ": " + t); }
    public void error(Throwable t, String m, Object... a) { Sink.log("ERROR", Sink.fmt(m, a) + ": " + t); }
    public boolean isErrorEnabled() { return Sink.enabled("ERROR"); }
}
