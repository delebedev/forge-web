package org.slf4j;
import org.slf4j.event.Level;
import org.slf4j.helpers.LegacyAbstractLogger;
import org.slf4j.helpers.MessageFormatter;
/** Shadow of slf4j's LoggerFactory for Wasm: no provider discovery; WARN and ERROR go to stderr, the rest is dropped. */
public final class LoggerFactory {
    private LoggerFactory() { }
    public static Logger getLogger(String name) { return new Min(name); }
    public static Logger getLogger(Class<?> c) { return new Min(c.getName()); }
    public static ILoggerFactory getILoggerFactory() { return LoggerFactory::getLogger; }
    static final class Min extends LegacyAbstractLogger {
        Min(String n) { this.name = n; }
        public boolean isTraceEnabled() { return false; }
        public boolean isDebugEnabled() { return false; }
        public boolean isInfoEnabled() { return false; }
        public boolean isWarnEnabled() { return true; }
        public boolean isErrorEnabled() { return true; }
        protected String getFullyQualifiedCallerName() { return null; }
        protected void handleNormalizedLoggingCall(Level level, Marker marker, String msg, Object[] args, Throwable t) {
            System.err.println(level + " " + name + " - " + MessageFormatter.basicArrayFormat(msg, args));
            if (t != null) t.printStackTrace();
        }
    }
}
