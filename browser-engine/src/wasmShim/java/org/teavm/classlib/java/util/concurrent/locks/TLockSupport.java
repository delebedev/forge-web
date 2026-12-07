package org.teavm.classlib.java.util.concurrent.locks;
import java.util.HashSet;
import java.util.Set;
/** park/unpark with per-thread permits on one monitor (TeaVM async). */
public final class TLockSupport {
    private static final Object M = new Object();
    private static final Set<Thread> PERMITS = new HashSet<>();
    public static void park() { parkNanos(0L); }
    public static void park(Object b) { parkNanos(0L); }
    public static void parkNanos(Object b, long n) { parkNanos(n); }
    public static void parkNanos(long n) {
        Thread me = Thread.currentThread();
        synchronized (M) {
            if (PERMITS.remove(me)) return;
            try { if (n <= 0) M.wait(); else M.wait(Math.max(1, n / 1_000_000)); } catch (InterruptedException e) { me.interrupt(); }
            PERMITS.remove(me);
        }
    }
    public static void unpark(Thread t) { if (t == null) return; synchronized (M) { PERMITS.add(t); M.notifyAll(); } }
}
