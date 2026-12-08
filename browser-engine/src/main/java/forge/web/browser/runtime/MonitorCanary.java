package forge.web.browser.runtime;

/**
 * Monitor hand-off between threads, checked the same way on every runtime. Leyline delivers late game updates
 * from a thread that enters the session's monitor while the player's receive may hold it; a runtime that never
 * lets that thread in loses every later frame. Each case starts a thread that blocks on a held monitor, then
 * releases it. The Wasm parity gate compares this report from the JVM with the module's.
 */
public final class MonitorCanary {
    private MonitorCanary() {}

    /** How long the holder keeps the monitor after starting the waiter; time enough to block on it. */
    private static final long HOLD_MS = 50;
    /** How long the waiter may take to enter once the monitor is free. */
    private static final long ENTER_MS = 2_000;

    public static String report() throws InterruptedException {
        return "contended monitor: " + contended(false) + "\n"
                + "contended monitor, waiter interrupted: " + contended(true) + "\n";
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
