package org.teavm.classlib.java.util.concurrent;
public class TConcurrentSkipListMap<K, V> extends java.util.TreeMap<K, V> implements java.util.concurrent.ConcurrentMap<K, V> {
    public TConcurrentSkipListMap() { }
    public TConcurrentSkipListMap(java.util.Comparator<? super K> c) { super(c); }
    public TConcurrentSkipListMap(java.util.Map<? extends K, ? extends V> m) { super(m); }
    public V putIfAbsent(K k, V v) { V o = get(k); if (o == null) put(k, v); return o; }
    public boolean remove(Object k, Object v) { if (containsKey(k) && java.util.Objects.equals(get(k), v)) { remove(k); return true; } return false; }
    public boolean replace(K k, V o, V n) { if (containsKey(k) && java.util.Objects.equals(get(k), o)) { put(k, n); return true; } return false; }
    public V replace(K k, V v) { return containsKey(k) ? put(k, v) : null; }
}
