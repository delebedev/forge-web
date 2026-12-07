package org.teavm.classlib.java.util.concurrent;
import java.util.*;
import java.util.concurrent.Callable;
public interface TExecutorService extends java.util.concurrent.Executor {
    void shutdown();
    List<Runnable> shutdownNow();
    boolean isShutdown();
    boolean isTerminated();
    boolean awaitTermination(long t, java.util.concurrent.TimeUnit u);
    <T> TFuture<T> submit(Callable<T> c);
    TFuture<?> submit(Runnable r);
    <T> TFuture<T> submit(Runnable r, T result);
    <T> List<TFuture<T>> invokeAll(Collection<? extends Callable<T>> tasks);
    <T> List<TFuture<T>> invokeAll(Collection<? extends Callable<T>> tasks, long t, java.util.concurrent.TimeUnit u);
    default void close() { shutdown(); }
}
