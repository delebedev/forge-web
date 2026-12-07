package org.teavm.classlib.java.util.concurrent.locks;
/** Read and write share one reentrant lock: correct, not concurrent (green threads run one at a time anyway). */
public class TReentrantReadWriteLock implements TReadWriteLock, java.io.Serializable {
    private final TReentrantLock l = new TReentrantLock();
    public TReentrantReadWriteLock() { }
    public TReentrantReadWriteLock(boolean fair) { }
    public TLock readLock() { return l; }
    public TLock writeLock() { return l; }
}
