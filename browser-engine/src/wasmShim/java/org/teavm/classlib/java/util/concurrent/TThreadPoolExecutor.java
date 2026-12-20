package org.teavm.classlib.java.util.concurrent;
import java.util.*;
import java.util.concurrent.Callable;
/**
 * Forge's macro playback runs on a one-thread pool. Tasks queue in order on one green thread,
 * started by the first task as the JDK's pool starts its first worker.
 */
public class TThreadPoolExecutor implements TExecutorService {
    private final TThreadFactory factory;
    private TExecutors.Worker worker;
    private boolean shut;
    public TThreadPoolExecutor(int core, int max, long keepAlive, java.util.concurrent.TimeUnit u, java.util.concurrent.BlockingQueue<Runnable> q) { this(core, max, keepAlive, u, q, null); }
    public TThreadPoolExecutor(int core, int max, long keepAlive, java.util.concurrent.TimeUnit u, java.util.concurrent.BlockingQueue<Runnable> q, TThreadFactory f) { factory = f; }
    public void allowCoreThreadTimeOut(boolean value) { }
    private synchronized TExecutors.Worker worker() {
        if (shut) throw new TRejectedExecutionException();
        if (worker == null) worker = new TExecutors.Worker(factory);
        return worker;
    }
    public void execute(Runnable r) { worker().execute(r); }
    public synchronized void shutdown() { shut = true; if (worker != null) worker.shutdown(); }
    public List<Runnable> shutdownNow() { shutdown(); return new ArrayList<>(); }
    public boolean isShutdown() { return shut; }
    public boolean isTerminated() { return shut; }
    public boolean awaitTermination(long t, java.util.concurrent.TimeUnit u) { return true; }
    public <T> TFuture<T> submit(Callable<T> c) { return worker().submit(c); }
    public TFuture<?> submit(Runnable r) { return submit(r, null); }
    public <T> TFuture<T> submit(Runnable r, T v) { return worker().submit(r, v); }
    public <T> List<TFuture<T>> invokeAll(Collection<? extends Callable<T>> tasks) { return worker().invokeAll(tasks); }
    public <T> List<TFuture<T>> invokeAll(Collection<? extends Callable<T>> tasks, long t, java.util.concurrent.TimeUnit u) { return invokeAll(tasks); }
}
