package org.teavm.classlib.java.util.concurrent;
/** Blocking latch on the object monitor (needs TeaVM async/coroutines). */
public class TCountDownLatch {
    private long c;
    public TCountDownLatch(int c) { this.c = c; }
    public synchronized void countDown() { if (c > 0 && --c == 0) notifyAll(); }
    public synchronized long getCount() { return c; }
    public synchronized void await() throws InterruptedException { while (c > 0) wait(); }
    public synchronized boolean await(long t, java.util.concurrent.TimeUnit u) throws InterruptedException {
        long end = System.currentTimeMillis() + u.toMillis(t);
        while (c > 0) { long left = end - System.currentTimeMillis(); if (left <= 0) return false; wait(left); }
        return true;
    }
}
