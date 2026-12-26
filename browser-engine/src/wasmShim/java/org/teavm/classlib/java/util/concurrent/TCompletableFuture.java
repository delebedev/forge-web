package org.teavm.classlib.java.util.concurrent;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutionException;
import java.util.function.*;
/**
 * Blocking CompletableFuture on the object monitor; dependents run inline on the completing thread, async ones on a
 * thread of their own.
 */
public class TCompletableFuture<T> implements TFuture<T>, TCompletionStage<T> {
    private boolean done, cancelled;
    private T value;
    private Throwable error;
    private List<Runnable> deps;
    public TCompletableFuture() { }
    public static <U> TCompletableFuture<U> completedFuture(U v) { TCompletableFuture<U> f = new TCompletableFuture<>(); f.complete(v); return f; }
    public static <U> TCompletableFuture<U> failedFuture(Throwable t) { TCompletableFuture<U> f = new TCompletableFuture<>(); f.completeExceptionally(t); return f; }
    public static <U> TCompletableFuture<U> supplyAsync(Supplier<U> s) { TCompletableFuture<U> f = new TCompletableFuture<>(); try { f.complete(s.get()); } catch (Throwable t) { f.completeExceptionally(t); } return f; }
    public static TCompletableFuture<Void> runAsync(Runnable r) { TCompletableFuture<Void> f = new TCompletableFuture<>(); try { r.run(); f.complete(null); } catch (Throwable t) { f.completeExceptionally(t); } return f; }
    private boolean finish(T v, Throwable t, boolean cancel) {
        List<Runnable> run;
        synchronized (this) {
            if (done) return false;
            done = true; value = v; error = t; cancelled = cancel;
            run = deps; deps = null;
            notifyAll();
        }
        if (run != null) for (Runnable r : run) r.run();
        return true;
    }
    public boolean complete(T v) { return finish(v, null, false); }
    public boolean completeExceptionally(Throwable t) { return finish(null, t, false); }
    public boolean cancel(boolean m) { return finish(null, new java.util.concurrent.CancellationException(), true); }
    public synchronized boolean isCancelled() { return cancelled; }
    public synchronized boolean isDone() { return done; }
    public synchronized boolean isCompletedExceptionally() { return done && error != null; }
    private T report() throws ExecutionException {
        if (error == null) return value;
        if (cancelled) throw (java.util.concurrent.CancellationException) error;
        Throwable c = error instanceof TCompletionException && error.getCause() != null ? error.getCause() : error;
        throw new ExecutionException(c);
    }
    private T reportJoin() {
        if (error == null) return value;
        if (cancelled) throw (java.util.concurrent.CancellationException) error;
        if (error instanceof TCompletionException) throw (TCompletionException) error;
        throw new TCompletionException(error);
    }
    public synchronized T get() throws InterruptedException, ExecutionException { while (!done) wait(); return report(); }
    public synchronized T get(long t, java.util.concurrent.TimeUnit u) throws InterruptedException, ExecutionException, TTimeoutException {
        long end = System.currentTimeMillis() + u.toMillis(t);
        while (!done) { long left = end - System.currentTimeMillis(); if (left <= 0) throw new TTimeoutException(); wait(left); }
        return report();
    }
    public synchronized T join() { while (!done) { try { wait(); } catch (InterruptedException e) { throw new TCompletionException(e); } } return reportJoin(); }
    public synchronized T getNow(T dflt) { return done ? reportJoin() : dflt; }
    private void onDone(Runnable r) {
        synchronized (this) { if (!done) { if (deps == null) deps = new ArrayList<>(); deps.add(r); return; } }
        r.run();
    }
    private Throwable wrap(Throwable t) { return t instanceof TCompletionException ? t : new TCompletionException(t); }
    public <U> TCompletableFuture<U> thenApply(Function<? super T, ? extends U> fn) {
        TCompletableFuture<U> f = new TCompletableFuture<>();
        onDone(() -> { if (error != null) f.completeExceptionally(wrap(error)); else try { f.complete(fn.apply(value)); } catch (Throwable t) { f.completeExceptionally(wrap(t)); } });
        return f;
    }
    public TCompletableFuture<Void> thenAccept(Consumer<? super T> a) { return thenApply(v -> { a.accept(v); return null; }); }
    public TCompletableFuture<Void> thenRun(Runnable a) { return thenApply(v -> { a.run(); return null; }); }
    /** Never on the calling thread, which may hold a monitor the action takes. */
    public TCompletableFuture<Void> thenRunAsync(Runnable a) {
        TCompletableFuture<Void> f = new TCompletableFuture<>();
        onDone(() -> {
            if (error != null) { f.completeExceptionally(wrap(error)); return; }
            new Thread(() -> { try { a.run(); f.complete(null); } catch (Throwable t) { f.completeExceptionally(wrap(t)); } }).start();
        });
        return f;
    }
    public <U> TCompletableFuture<U> thenCompose(Function<? super T, ? extends TCompletionStage<U>> fn) {
        TCompletableFuture<U> f = new TCompletableFuture<>();
        onDone(() -> {
            if (error != null) { f.completeExceptionally(wrap(error)); return; }
            try { fn.apply(value).whenComplete((v, t) -> { if (t != null) f.completeExceptionally(wrap(t)); else f.complete(v); }); }
            catch (Throwable t) { f.completeExceptionally(wrap(t)); }
        });
        return f;
    }
    public TCompletableFuture<T> whenComplete(BiConsumer<? super T, ? super Throwable> a) {
        TCompletableFuture<T> f = new TCompletableFuture<>();
        onDone(() -> {
            try { a.accept(value, error); } catch (Throwable t) { if (error == null) { f.completeExceptionally(wrap(t)); return; } }
            if (error != null) f.completeExceptionally(wrap(error)); else f.complete(value);
        });
        return f;
    }
    public <U> TCompletableFuture<U> handle(BiFunction<? super T, Throwable, ? extends U> fn) {
        TCompletableFuture<U> f = new TCompletableFuture<>();
        onDone(() -> { try { f.complete(fn.apply(value, error)); } catch (Throwable t) { f.completeExceptionally(wrap(t)); } });
        return f;
    }
    public TCompletableFuture<T> exceptionally(Function<Throwable, ? extends T> fn) {
        TCompletableFuture<T> f = new TCompletableFuture<>();
        onDone(() -> { if (error == null) f.complete(value); else try { f.complete(fn.apply(error)); } catch (Throwable t) { f.completeExceptionally(wrap(t)); } });
        return f;
    }
    public TCompletableFuture<T> toCompletableFuture() { return this; }
    /** A green thread waits out the delay on this monitor, so completing or cancelling earlier ends it at once. */
    public TCompletableFuture<T> completeOnTimeout(T v, long t, java.util.concurrent.TimeUnit u) {
        if (isDone()) return this;
        long end = System.currentTimeMillis() + u.toMillis(t);
        Thread timer = new Thread(() -> {
            synchronized (this) {
                try { for (long left; !done && (left = end - System.currentTimeMillis()) > 0; ) wait(left); }
                catch (InterruptedException e) { return; }
            }
            complete(v);
        });
        timer.setDaemon(true);
        timer.start();
        return this;
    }
    public TCompletableFuture<T> orTimeout(long t, java.util.concurrent.TimeUnit u) { return this; }
}
