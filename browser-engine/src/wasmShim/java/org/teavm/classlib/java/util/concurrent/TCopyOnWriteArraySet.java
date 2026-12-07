package org.teavm.classlib.java.util.concurrent;
/** Snapshot-iterating set backed by CopyOnWriteArrayList. */
public class TCopyOnWriteArraySet<E> extends java.util.AbstractSet<E> implements java.io.Serializable {
    private final java.util.concurrent.CopyOnWriteArrayList<E> al = new java.util.concurrent.CopyOnWriteArrayList<>();
    public TCopyOnWriteArraySet() { }
    public TCopyOnWriteArraySet(java.util.Collection<? extends E> c) { addAll(c); }
    public int size() { return al.size(); }
    public boolean contains(Object o) { return al.contains(o); }
    public boolean add(E e) { if (al.contains(e)) return false; return al.add(e); }
    public boolean remove(Object o) { return al.remove(o); }
    public void clear() { al.clear(); }
    public java.util.Iterator<E> iterator() { return al.iterator(); }
}
