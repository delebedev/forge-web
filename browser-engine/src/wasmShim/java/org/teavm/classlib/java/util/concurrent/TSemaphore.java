package org.teavm.classlib.java.util.concurrent;
/** Blocking counting semaphore on the object monitor. */
public class TSemaphore implements java.io.Serializable {
    private int permits;
    public TSemaphore(int p) { permits = p; }
    public TSemaphore(int p, boolean fair) { permits = p; }
    public synchronized void acquire() throws InterruptedException { while (permits <= 0) wait(); permits--; }
    public synchronized void acquire(int n) throws InterruptedException { while (permits < n) wait(); permits -= n; }
    public synchronized boolean tryAcquire() { if (permits <= 0) return false; permits--; return true; }
    public synchronized boolean tryAcquire(long t, java.util.concurrent.TimeUnit u) throws InterruptedException {
        long end = System.currentTimeMillis() + u.toMillis(t);
        while (permits <= 0) { long left = end - System.currentTimeMillis(); if (left <= 0) return false; wait(left); }
        permits--; return true;
    }
    public synchronized void release() { permits++; notifyAll(); }
    public synchronized void release(int n) { permits += n; notifyAll(); }
    public synchronized int availablePermits() { return permits; }
    public synchronized int drainPermits() { int p = permits; permits = 0; return p; }
}
