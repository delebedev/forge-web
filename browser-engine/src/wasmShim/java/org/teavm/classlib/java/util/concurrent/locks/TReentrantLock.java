package org.teavm.classlib.java.util.concurrent.locks;
/** Owner-tracking reentrant lock on the object monitor; blocks other green threads (TeaVM async). */
public class TReentrantLock implements TLock, java.io.Serializable {
    private Thread owner;
    private int holds;
    public TReentrantLock() { }
    public TReentrantLock(boolean fair) { }
    public synchronized void lock() {
        Thread me = Thread.currentThread();
        while (owner != null && owner != me) { try { wait(); } catch (InterruptedException e) { Thread.currentThread().interrupt(); } }
        owner = me; holds++;
    }
    public void lockInterruptibly() { lock(); }
    public synchronized void unlock() {
        if (owner != Thread.currentThread()) throw new IllegalMonitorStateException();
        if (--holds == 0) { owner = null; notifyAll(); }
    }
    public synchronized boolean tryLock() {
        Thread me = Thread.currentThread();
        if (owner != null && owner != me) return false;
        owner = me; holds++; return true;
    }
    public synchronized boolean tryLock(long t, java.util.concurrent.TimeUnit u) throws InterruptedException {
        Thread me = Thread.currentThread();
        long end = System.currentTimeMillis() + u.toMillis(t);
        while (owner != null && owner != me) { long left = end - System.currentTimeMillis(); if (left <= 0) return false; wait(left); }
        owner = me; holds++; return true;
    }
    public synchronized boolean isHeldByCurrentThread() { return owner == Thread.currentThread(); }
    public synchronized boolean isLocked() { return owner != null; }
    public synchronized int getHoldCount() { return owner == Thread.currentThread() ? holds : 0; }
}
