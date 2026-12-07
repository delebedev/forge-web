package org.teavm.classlib.java.util.concurrent;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutionException;
/** Runs the task inline, at most once, on the first run() or get(). No real concurrency. */
public class TFutureTask<V> implements TRunnableFuture<V>, TScheduledFuture<V> {
    private Callable<V> c; private V v; private Throwable err; private boolean done, cancelled;
    public TFutureTask(Callable<V> c) { this.c = c; }
    public TFutureTask(Runnable r, V result) { this.c = () -> { r.run(); return result; }; }
    public void run() { if (done || cancelled) return; done = true; try { v = c.call(); } catch (Throwable t) { err = t; } }
    public boolean cancel(boolean m) { if (done) return false; cancelled = true; return true; }
    public boolean isCancelled() { return cancelled; }
    public boolean isDone() { return done || cancelled; }
    public V get() throws ExecutionException { run(); if (cancelled && !done) throw new java.util.concurrent.CancellationException(); if (err != null) throw new ExecutionException(err); return v; }
    public V get(long t, java.util.concurrent.TimeUnit u) throws ExecutionException { return get(); }
}
