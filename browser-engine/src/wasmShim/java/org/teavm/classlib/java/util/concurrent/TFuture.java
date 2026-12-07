package org.teavm.classlib.java.util.concurrent;
public interface TFuture<V> {
    boolean cancel(boolean mayInterrupt);
    boolean isCancelled();
    boolean isDone();
    V get() throws InterruptedException, java.util.concurrent.ExecutionException;
    V get(long t, java.util.concurrent.TimeUnit u) throws InterruptedException, java.util.concurrent.ExecutionException, TTimeoutException;
}
