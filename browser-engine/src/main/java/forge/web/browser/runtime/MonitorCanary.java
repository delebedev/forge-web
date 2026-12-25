package forge.web.browser.runtime;

import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

/**
 * Monitor hand-off between threads and future timeouts, checked the same way on every runtime. Leyline delivers late game updates
 * from a thread that enters the session's monitor while the player's receive may hold it; a runtime that never
 * lets that thread in loses every later frame. Each case starts a thread that blocks on a held monitor, then
 * releases it. The future cases cover match clock deadlines. The Wasm parity gate compares this report from the JVM with the module's.
 */
public final class MonitorCanary {
    private MonitorCanary() {}

    /** How long the holder keeps the monitor after starting the waiter; time enough to block on it. */
    private static final long HOLD_MS = 50;
    /** How long the waiter may take to enter once the monitor is free. */
    private static final long ENTER_MS = 2_000;

    public static String report() throws InterruptedException {
        return "contended monitor: " + contended(false) + "\n"
                + "contended monitor, waiter interrupted: " + contended(true) + "\n"
                + "future timeout: " + timeout() + "\n"
                + "future timeout, cancelled first: " + cancelledTimeout() + "\n"
                + "async action on a done future: " + asyncOnDone() + "\n";
    }

    private static String timeout() throws InterruptedException {
        CountDownLatch ran = new CountDownLatch(1);
        long start = System.nanoTime();
        CompletableFuture<String> future = new CompletableFuture<String>()
                .completeOnTimeout("timed out", HOLD_MS, TimeUnit.MILLISECONDS);
        future.thenRunAsync(ran::countDown);
        boolean early = future.isDone();
        if (!ran.await(ENTER_MS, TimeUnit.MILLISECONDS)) {
            return "never completed";
        }
        // A clock may round a millisecond down.
        boolean waited = System.nanoTime() - start >= TimeUnit.MILLISECONDS.toNanos(HOLD_MS - 2);
        return future.join() + (early || !waited ? " too early" : " after the delay");
    }

    private static String cancelledTimeout() throws InterruptedException {
        boolean[] ran = new boolean[1];
        CompletableFuture<String> future = new CompletableFuture<String>()
                .completeOnTimeout("timed out", HOLD_MS, TimeUnit.MILLISECONDS);
        future.thenRunAsync(() -> ran[0] = true);
        future.cancel(false);
        Thread.sleep(HOLD_MS * 3);
        return future.isCancelled() && !ran[0] ? "never fired" : "fired";
    }

    private static String asyncOnDone() throws InterruptedException {
        Object monitor = new Object();
        boolean[] ran = new boolean[1];
        boolean inline;
        CountDownLatch done = new CountDownLatch(1);
        synchronized (monitor) {
            CompletableFuture.completedFuture("done").thenRunAsync(() -> {
                synchronized (monitor) {
                    ran[0] = true;
                }
                done.countDown();
            });
            inline = ran[0];
        }
        if (!done.await(ENTER_MS, TimeUnit.MILLISECONDS)) {
            return "never ran";
        }
        return inline ? "ran on the caller" : "ran apart from the caller";
    }

    private static String contended(boolean interrupt) throws InterruptedException {
        Object monitor = new Object();
        boolean[] entered = new boolean[1];
        boolean[] interrupted = new boolean[1];
        Thread waiter = new Thread(() -> {
            synchronized (monitor) {
                entered[0] = true;
                interrupted[0] = Thread.currentThread().isInterrupted();
            }
        });
        synchronized (monitor) {
            waiter.start();
            Thread.sleep(HOLD_MS);
            if (interrupt) {
                waiter.interrupt();
            }
        }
        waiter.join(ENTER_MS);
        if (!entered[0]) {
            return "the waiter never entered";
        }
        // As on the JDK, entering a monitor is not interruptible: the waiter enters with its interrupt pending.
        return interrupt ? "entered, interrupt " + (interrupted[0] ? "pending" : "lost") : "entered";
    }
}
