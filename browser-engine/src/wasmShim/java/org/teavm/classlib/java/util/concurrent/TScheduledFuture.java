package org.teavm.classlib.java.util.concurrent;
public interface TScheduledFuture<V> extends TFuture<V> { default long getDelay(java.util.concurrent.TimeUnit u) { return 0; } }
