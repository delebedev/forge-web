package org.teavm.classlib.java.util.concurrent;
public interface TScheduledExecutorService extends TExecutorService {
    TScheduledFuture<?> schedule(Runnable r, long d, java.util.concurrent.TimeUnit u);
    TScheduledFuture<?> scheduleWithFixedDelay(Runnable r, long i, long d, java.util.concurrent.TimeUnit u);
    TScheduledFuture<?> scheduleAtFixedRate(Runnable r, long i, long d, java.util.concurrent.TimeUnit u);
}
