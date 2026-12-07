package org.teavm.classlib.java.util.concurrent;
import java.util.*;
import java.util.concurrent.Callable;
/**
 * Pools run tasks inline on the caller (Forge AI: deterministic, cooperative deadline).
 * Single-thread scheduled executors get one real green thread (Leyline's spectator pump).
 */
public class TExecutors {
    static class Inline implements TScheduledExecutorService {
        boolean shut;
        public void execute(Runnable r) { r.run(); }
        public void shutdown() { shut = true; }
        public List<Runnable> shutdownNow() { shut = true; return new ArrayList<>(); }
        public boolean isShutdown() { return shut; }
        public boolean isTerminated() { return shut; }
        public boolean awaitTermination(long t, java.util.concurrent.TimeUnit u) { return true; }
        public <T> TFuture<T> submit(Callable<T> c) { TFutureTask<T> f = new TFutureTask<>(c); f.run(); return f; }
        public TFuture<?> submit(Runnable r) { return submit(r, null); }
        public <T> TFuture<T> submit(Runnable r, T v) { TFutureTask<T> f = new TFutureTask<>(r, v); f.run(); return f; }
        public <T> List<TFuture<T>> invokeAll(Collection<? extends Callable<T>> tasks) { List<TFuture<T>> l = new ArrayList<>(); for (Callable<T> c : tasks) l.add(submit(c)); return l; }
        public <T> List<TFuture<T>> invokeAll(Collection<? extends Callable<T>> tasks, long t, java.util.concurrent.TimeUnit u) { return invokeAll(tasks); }
        public TScheduledFuture<?> schedule(Runnable r, long d, java.util.concurrent.TimeUnit u) { TFutureTask<Object> f = new TFutureTask<>(r, null); f.run(); return f; }
        public TScheduledFuture<?> scheduleWithFixedDelay(Runnable r, long i, long d, java.util.concurrent.TimeUnit u) { throw new UnsupportedOperationException("inline executor cannot repeat"); }
        public TScheduledFuture<?> scheduleAtFixedRate(Runnable r, long i, long d, java.util.concurrent.TimeUnit u) { throw new UnsupportedOperationException("inline executor cannot repeat"); }
    }
    /** One green thread; tasks queue in order; repeating tasks sleep between runs. */
    static class Worker extends Inline {
        private final LinkedList<Runnable> q = new LinkedList<>();
        private final Thread t;
        Worker(TThreadFactory f) {
            Runnable loop = () -> {
                while (true) {
                    Runnable r;
                    synchronized (q) {
                        while (q.isEmpty() && !shut) { try { q.wait(); } catch (InterruptedException e) { return; } }
                        if (shut) return;
                        r = q.removeFirst();
                    }
                    try { r.run(); } catch (Throwable e) { e.printStackTrace(); }
                }
            };
            t = f == null ? new Thread(loop) : f.newThread(loop);
            t.setDaemon(true);
            t.start();
        }
        private void enqueue(Runnable r) { synchronized (q) { q.add(r); q.notifyAll(); } }
        public void execute(Runnable r) { enqueue(r); }
        public void shutdown() { synchronized (q) { shut = true; q.notifyAll(); } }
        public List<Runnable> shutdownNow() { shutdown(); return new ArrayList<>(); }
        public <T> TFuture<T> submit(Callable<T> c) { TFutureTask<T> f = new TFutureTask<>(c); enqueue(f::run); return f; }
        public <T> TFuture<T> submit(Runnable r, T v) { TFutureTask<T> f = new TFutureTask<>(r, v); enqueue(f::run); return f; }
        public TScheduledFuture<?> schedule(Runnable r, long d, java.util.concurrent.TimeUnit u) {
            TFutureTask<Object> f = new TFutureTask<>(r, null);
            long ms = u.toMillis(d);
            enqueue(() -> { if (ms > 0) try { Thread.sleep(ms); } catch (InterruptedException e) { return; } f.run(); });
            return f;
        }
        public TScheduledFuture<?> scheduleWithFixedDelay(Runnable r, long i, long d, java.util.concurrent.TimeUnit u) {
            Repeat rep = new Repeat();
            long first = u.toMillis(i), delay = u.toMillis(d);
            Thread th = new Thread(() -> {
                try {
                    if (first > 0) Thread.sleep(first);
                    while (!rep.cancelled && !shut) { r.run(); Thread.sleep(Math.max(1, delay)); }
                } catch (InterruptedException e) { } catch (Throwable e) { e.printStackTrace(); }
            });
            th.setDaemon(true);
            th.start();
            return rep;
        }
        public TScheduledFuture<?> scheduleAtFixedRate(Runnable r, long i, long d, java.util.concurrent.TimeUnit u) { return scheduleWithFixedDelay(r, i, d, u); }
    }
    static class Repeat implements TScheduledFuture<Object> {
        volatile boolean cancelled;
        public boolean cancel(boolean m) { cancelled = true; return true; }
        public boolean isCancelled() { return cancelled; }
        public boolean isDone() { return cancelled; }
        public Object get() { return null; }
        public Object get(long t, java.util.concurrent.TimeUnit u) { return null; }
    }
    public static TExecutorService newCachedThreadPool() { return new Inline(); }
    public static TExecutorService newCachedThreadPool(TThreadFactory f) { return new Inline(); }
    public static TExecutorService newFixedThreadPool(int n) { return new Inline(); }
    public static TExecutorService newFixedThreadPool(int n, TThreadFactory f) { return new Inline(); }
    public static TExecutorService newSingleThreadExecutor() { return new Inline(); }
    public static TExecutorService newSingleThreadExecutor(TThreadFactory f) { return new Inline(); }
    public static TExecutorService newWorkStealingPool() { return new Inline(); }
    public static TExecutorService newWorkStealingPool(int n) { return new Inline(); }
    public static TScheduledExecutorService newScheduledThreadPool(int n) { return new Inline(); }
    public static TScheduledExecutorService newScheduledThreadPool(int n, TThreadFactory f) { return new Inline(); }
    public static TScheduledExecutorService newSingleThreadScheduledExecutor() { return new Worker(null); }
    public static TScheduledExecutorService newSingleThreadScheduledExecutor(TThreadFactory f) { return new Worker(f); }
    public static TThreadFactory defaultThreadFactory() { return Thread::new; }
}
