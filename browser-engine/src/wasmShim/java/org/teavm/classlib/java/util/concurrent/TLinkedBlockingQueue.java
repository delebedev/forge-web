package org.teavm.classlib.java.util.concurrent;
import java.util.ArrayDeque;
import java.util.Collection;
import java.util.Iterator;
/** Blocking FIFO on the object monitor. Iteration works on a snapshot (weakly consistent like the JDK's). */
public class TLinkedBlockingQueue<E> extends java.util.AbstractQueue<E> implements java.io.Serializable {
    private final ArrayDeque<E> q = new ArrayDeque<>();
    public TLinkedBlockingQueue() { }
    public TLinkedBlockingQueue(int cap) { }
    public TLinkedBlockingQueue(Collection<? extends E> c) { q.addAll(c); }
    public synchronized boolean offer(E e) { q.add(e); notifyAll(); return true; }
    public boolean offer(E e, long t, java.util.concurrent.TimeUnit u) { return offer(e); }
    public void put(E e) { offer(e); }
    public synchronized E poll() { return q.poll(); }
    public synchronized E peek() { return q.peek(); }
    public synchronized E take() throws InterruptedException { while (q.isEmpty()) wait(); return q.poll(); }
    public synchronized E poll(long t, java.util.concurrent.TimeUnit u) throws InterruptedException {
        long end = System.currentTimeMillis() + Math.max(1, u.toMillis(t));
        while (q.isEmpty()) { long left = end - System.currentTimeMillis(); if (left <= 0) return null; wait(left); }
        return q.poll();
    }
    public synchronized int size() { return q.size(); }
    public synchronized Iterator<E> iterator() { return new ArrayDeque<>(q).iterator(); }
    public synchronized boolean remove(Object o) { return q.remove(o); }
    public synchronized void clear() { q.clear(); }
    public synchronized int drainTo(Collection<? super E> c) { int n = q.size(); c.addAll(q); q.clear(); return n; }
    public int remainingCapacity() { return Integer.MAX_VALUE; }
}
