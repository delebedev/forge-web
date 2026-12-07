package io.sentry;
/** Stub replacing Sentry in the Wasm module. */
public final class Sentry {
    public static void addBreadcrumb(Breadcrumb b) { }
    public static void addBreadcrumb(String b) { }
    public static io.sentry.protocol.SentryId captureMessage(String m) { return new io.sentry.protocol.SentryId(); }
    public static io.sentry.protocol.SentryId captureException(Throwable t) { return new io.sentry.protocol.SentryId(); }
    public static void setExtra(String k, String v) { }
    public static void removeExtra(String k) { }
}
