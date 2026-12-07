package org.slf4j;
import org.slf4j.event.Level;
import org.slf4j.helpers.LegacyAbstractLogger;
import org.slf4j.helpers.MessageFormatter;
/**
 * Shadow of slf4j's LoggerFactory for Wasm: no provider discovery. ERROR goes to stderr (console.error), WARN to
 * stdout (console.log), the rest is dropped. A warning is not an error: the page counts console.error as one, and
 * CheerpJ's logback writes every level to stdout.
 */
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
            java.io.PrintStream out = level == Level.ERROR ? System.err : System.out;
            out.println(level + " " + name + " - " + MessageFormatter.basicArrayFormat(msg, args));
            if (t != null) t.printStackTrace(out);
        }
    }
}
