package org.teavm.classlib.java.util.concurrent.atomic;
public class TAtomicReferenceArray<E> implements java.io.Serializable {
    private final Object[] a;
    public TAtomicReferenceArray(int n) { a = new Object[n]; }
    public TAtomicReferenceArray(E[] src) { a = src.clone(); }
    public int length() { return a.length; }
    @SuppressWarnings("unchecked") public E get(int i) { return (E) a[i]; }
    public void set(int i, E v) { a[i] = v; }
    public void lazySet(int i, E v) { a[i] = v; }
    @SuppressWarnings("unchecked") public E getAndSet(int i, E v) { Object o = a[i]; a[i] = v; return (E) o; }
    public boolean compareAndSet(int i, E e, E v) { if (a[i] == e) { a[i] = v; return true; } return false; }
    public boolean weakCompareAndSet(int i, E e, E v) { return compareAndSet(i, e, v); }
}
