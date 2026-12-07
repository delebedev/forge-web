package org.teavm.classlib.java.util.concurrent;

import java.util.AbstractCollection;
import java.util.AbstractMap;
import java.util.AbstractSet;
import java.util.Collection;
import java.util.Enumeration;
import java.util.Iterator;
import java.util.Map;
import java.util.NoSuchElementException;
import java.util.Set;
import java.util.function.BiConsumer;
import java.util.function.BiFunction;
import java.util.function.Function;

/**
 * Single-threaded ConcurrentHashMap that iterates in the JDK's order: same hash spread, table sizing,
 * resize points, bin append, resize split (lastRun reuse, prefix prepended) and tree-bin prepend.
 * Forge iterates ConcurrentHashMaps (ItemPool, so deck and library order) and the game must match the JVM.
 * Green threads switch only at suspension points, none of which occur inside these methods.
 * Not reproduced: untreeify on removal (tree bins need nine colliding keys in a table of 64 or more).
 */
public class TConcurrentHashMap<K, V> extends AbstractMap<K, V> implements java.util.concurrent.ConcurrentMap<K, V>, java.io.Serializable {
    private static final int MAXIMUM_CAPACITY = 1 << 30;
    private static final int DEFAULT_CAPACITY = 16;
    private static final int TREEIFY_THRESHOLD = 8;
    private static final int UNTREEIFY_THRESHOLD = 6;
    private static final int MIN_TREEIFY_CAPACITY = 64;
    private static final int HASH_BITS = 0x7fffffff;

    static final class Node<K, V> implements Map.Entry<K, V> {
        final int hash;
        final K key;
        V val;
        Node<K, V> next;
        Node(int hash, K key, V val, Node<K, V> next) { this.hash = hash; this.key = key; this.val = val; this.next = next; }
        public K getKey() { return key; }
        public V getValue() { return val; }
        public V setValue(V v) { if (v == null) throw new NullPointerException(); V o = val; val = v; return o; }
        public int hashCode() { return key.hashCode() ^ val.hashCode(); }
        public boolean equals(Object o) {
            if (!(o instanceof Map.Entry)) return false;
            Map.Entry<?, ?> e = (Map.Entry<?, ?>) o;
            return key.equals(e.getKey()) && val.equals(e.getValue());
        }
        public String toString() { return key + "=" + val; }
    }

    private Node<K, V>[] table;
    private boolean[] tree; // bins the JDK would hold as a TreeBin (new nodes go first)
    private int sizeCtl;
    private int count;

    public TConcurrentHashMap() { }
    public TConcurrentHashMap(int initialCapacity) { this(initialCapacity, 0.75f, 1); }
    public TConcurrentHashMap(int initialCapacity, float loadFactor) { this(initialCapacity, loadFactor, 1); }
    public TConcurrentHashMap(int initialCapacity, float loadFactor, int concurrencyLevel) {
        if (!(loadFactor > 0.0f) || initialCapacity < 0 || concurrencyLevel <= 0) throw new IllegalArgumentException();
        if (initialCapacity < concurrencyLevel) initialCapacity = concurrencyLevel;
        long size = (long) (1.0 + (long) initialCapacity / loadFactor);
        sizeCtl = size >= (long) MAXIMUM_CAPACITY ? MAXIMUM_CAPACITY : tableSizeFor((int) size);
    }
    public TConcurrentHashMap(Map<? extends K, ? extends V> m) { sizeCtl = DEFAULT_CAPACITY; putAll(m); }

    static int spread(int h) { return (h ^ (h >>> 16)) & HASH_BITS; }
    static int tableSizeFor(int c) {
        int n = -1 >>> Integer.numberOfLeadingZeros(c - 1);
        return n < 0 ? 1 : n >= MAXIMUM_CAPACITY ? MAXIMUM_CAPACITY : n + 1;
    }

    @SuppressWarnings("unchecked")
    private void newTable(int n) { table = (Node<K, V>[]) new Node[n]; tree = new boolean[n]; }

    private Node<K, V>[] initTable() {
        if (table == null) {
            int n = sizeCtl > 0 ? sizeCtl : DEFAULT_CAPACITY;
            newTable(n);
            sizeCtl = n - (n >>> 2);
        }
        return table;
    }

    private Node<K, V> find(Object key) {
        if (key == null) throw new NullPointerException();
        Node<K, V>[] tab = table;
        if (tab == null) return null;
        int h = spread(key.hashCode());
        for (Node<K, V> e = tab[(tab.length - 1) & h]; e != null; e = e.next)
            if (e.hash == h && (e.key == key || key.equals(e.key))) return e;
        return null;
    }

    /** Inserts a new node for a key known to be absent; mirrors putVal's placement, treeify and addCount. */
    private void insert(int h, K key, V val) {
        Node<K, V>[] tab = table == null ? initTable() : table;
        int i = (tab.length - 1) & h;
        Node<K, V> f = tab[i];
        int binCount;
        if (f == null) {
            tab[i] = new Node<>(h, key, val, null);
            binCount = 1;
        } else if (tree[i]) {
            tab[i] = new Node<>(h, key, val, f);
            binCount = 2;
        } else {
            binCount = 1;
            Node<K, V> p = f;
            while (p.next != null) { p = p.next; binCount++; }
            p.next = new Node<>(h, key, val, null);
            if (binCount >= TREEIFY_THRESHOLD) treeifyBin(i);
        }
        count++;
        addCount(binCount);
    }

    private void addCount(int check) {
        if (check < 0) return;
        Node<K, V>[] tab;
        while (count >= sizeCtl && (tab = table) != null && tab.length < MAXIMUM_CAPACITY) transfer();
    }

    private void treeifyBin(int index) {
        int n = table.length;
        if (n < MIN_TREEIFY_CAPACITY) tryPresize(n << 1);
        else tree[index] = true;
    }

    private void tryPresize(int size) {
        int c = size >= (MAXIMUM_CAPACITY >>> 1) ? MAXIMUM_CAPACITY : tableSizeFor(size + (size >>> 1) + 1);
        while (sizeCtl >= 0) {
            int sc = sizeCtl;
            if (table == null || table.length == 0) {
                int n = sc > c ? sc : c;
                newTable(n);
                sizeCtl = n - (n >>> 2);
            } else if (c <= sc || table.length >= MAXIMUM_CAPACITY) {
                break;
            } else {
                transfer();
            }
        }
    }

    private void transfer() {
        Node<K, V>[] tab = table;
        boolean[] trees = tree;
        int n = tab.length;
        @SuppressWarnings("unchecked") Node<K, V>[] next = (Node<K, V>[]) new Node[n << 1];
        boolean[] nextTree = new boolean[n << 1];
        for (int i = n - 1; i >= 0; i--) {
            Node<K, V> f = tab[i];
            if (f == null) continue;
            if (!trees[i]) {
                int runBit = f.hash & n;
                Node<K, V> lastRun = f;
                for (Node<K, V> p = f.next; p != null; p = p.next) {
                    int b = p.hash & n;
                    if (b != runBit) { runBit = b; lastRun = p; }
                }
                Node<K, V> ln, hn;
                if (runBit == 0) { ln = lastRun; hn = null; } else { hn = lastRun; ln = null; }
                for (Node<K, V> p = f; p != lastRun; p = p.next) {
                    if ((p.hash & n) == 0) ln = new Node<>(p.hash, p.key, p.val, ln);
                    else hn = new Node<>(p.hash, p.key, p.val, hn);
                }
                next[i] = ln;
                next[i + n] = hn;
            } else {
                Node<K, V> lo = null, loTail = null, hi = null, hiTail = null;
                int lc = 0, hc = 0;
                for (Node<K, V> e = f; e != null; e = e.next) {
                    Node<K, V> p = new Node<>(e.hash, e.key, e.val, null);
                    if ((e.hash & n) == 0) { if (loTail == null) lo = p; else loTail.next = p; loTail = p; lc++; }
                    else { if (hiTail == null) hi = p; else hiTail.next = p; hiTail = p; hc++; }
                }
                next[i] = lo;
                next[i + n] = hi;
                nextTree[i] = lc > UNTREEIFY_THRESHOLD;
                nextTree[i + n] = hc > UNTREEIFY_THRESHOLD;
            }
        }
        table = next;
        tree = nextTree;
        sizeCtl = (n << 1) - (n >>> 1);
    }

    private V removeNode(Object key, Object value) {
        if (key == null) throw new NullPointerException();
        Node<K, V>[] tab = table;
        if (tab == null) return null;
        int h = spread(key.hashCode());
        int i = (tab.length - 1) & h;
        for (Node<K, V> e = tab[i], pred = null; e != null; pred = e, e = e.next) {
            if (e.hash == h && (e.key == key || key.equals(e.key))) {
                V ev = e.val;
                if (value != null && value != ev && !value.equals(ev)) return null;
                if (pred == null) tab[i] = e.next; else pred.next = e.next;
                count--;
                return ev;
            }
        }
        return null;
    }

    @Override public int size() { return count; }
    @Override public boolean isEmpty() { return count == 0; }
    public long mappingCount() { return count; }
    @Override public V get(Object key) { Node<K, V> e = find(key); return e == null ? null : e.val; }
    @Override public boolean containsKey(Object key) { return find(key) != null; }
    @Override public boolean containsValue(Object value) {
        if (value == null) throw new NullPointerException();
        for (Node<K, V> e : nodes()) if (e.val == value || value.equals(e.val)) return true;
        return false;
    }
    public boolean contains(Object value) { return containsValue(value); }
    @Override public V getOrDefault(Object key, V d) { V v = get(key); return v == null ? d : v; }

    private V putVal(K key, V value, boolean onlyIfAbsent) {
        if (key == null || value == null) throw new NullPointerException();
        Node<K, V> e = find(key);
        if (e != null) {
            V old = e.val;
            if (!onlyIfAbsent) e.val = value;
            touched(e);
            return old;
        }
        insert(spread(key.hashCode()), key, value);
        return null;
    }

    /** A key found in a list bin at position eight or later makes the JDK treeify that bin (putVal, compute, merge). */
    private void touched(Node<K, V> e) {
        int i = (table.length - 1) & e.hash;
        if (tree[i]) return;
        int pos = 1;
        for (Node<K, V> p = table[i]; p != e; p = p.next) pos++;
        if (pos >= TREEIFY_THRESHOLD) treeifyBin(i);
    }

    @Override public V put(K key, V value) { return putVal(key, value, false); }
    @Override public V putIfAbsent(K key, V value) { return putVal(key, value, true); }
    @Override public void putAll(Map<? extends K, ? extends V> m) {
        tryPresize(m.size());
        for (Map.Entry<? extends K, ? extends V> e : m.entrySet()) putVal(e.getKey(), e.getValue(), false);
    }
    @Override public V remove(Object key) { return removeNode(key, null); }
    @Override public boolean remove(Object key, Object value) { if (key == null) throw new NullPointerException(); return value != null && removeNode(key, value) != null; }
    @Override public boolean replace(K key, V oldValue, V newValue) {
        if (key == null || oldValue == null || newValue == null) throw new NullPointerException();
        Node<K, V> e = find(key);
        if (e == null || !(e.val == oldValue || oldValue.equals(e.val))) return false;
        e.val = newValue;
        return true;
    }
    @Override public V replace(K key, V value) {
        if (key == null || value == null) throw new NullPointerException();
        Node<K, V> e = find(key);
        if (e == null) return null;
        V o = e.val; e.val = value; return o;
    }
    @Override public void clear() {
        if (table != null) { for (int i = 0; i < table.length; i++) { table[i] = null; tree[i] = false; } }
        count = 0;
    }

    @Override public V computeIfAbsent(K key, Function<? super K, ? extends V> fn) {
        if (key == null || fn == null) throw new NullPointerException();
        Node<K, V> e = find(key);
        if (e != null) { touched(e); return e.val; }
        V v = fn.apply(key);
        if (v != null && find(key) == null) insert(spread(key.hashCode()), key, v);
        return v;
    }
    @Override public V computeIfPresent(K key, BiFunction<? super K, ? super V, ? extends V> fn) {
        if (key == null || fn == null) throw new NullPointerException();
        Node<K, V> e = find(key);
        if (e == null) return null;
        V v = fn.apply(key, e.val);
        if (v != null) e.val = v; else removeNode(key, null);
        return v;
    }
    @Override public V compute(K key, BiFunction<? super K, ? super V, ? extends V> fn) {
        if (key == null || fn == null) throw new NullPointerException();
        Node<K, V> e = find(key);
        V v = fn.apply(key, e == null ? null : e.val);
        if (e != null) { if (v != null) { e.val = v; touched(e); } else removeNode(key, null); }
        else if (v != null) insert(spread(key.hashCode()), key, v);
        return v;
    }
    @Override public V merge(K key, V value, BiFunction<? super V, ? super V, ? extends V> fn) {
        if (key == null || value == null || fn == null) throw new NullPointerException();
        Node<K, V> e = find(key);
        if (e == null) { insert(spread(key.hashCode()), key, value); return value; }
        V v = fn.apply(e.val, value);
        if (v != null) { e.val = v; touched(e); } else removeNode(key, null);
        return v;
    }
    @Override public void forEach(BiConsumer<? super K, ? super V> action) { for (Node<K, V> e : nodes()) action.accept(e.key, e.val); }
    @Override public void replaceAll(BiFunction<? super K, ? super V, ? extends V> fn) { for (Node<K, V> e : nodes()) e.val = fn.apply(e.key, e.val); }

    /** Weakly consistent traversal in table order, like the JDK's Traverser on a table that is not resizing. */
    private final class NodeIterator implements Iterator<Node<K, V>> {
        private final Node<K, V>[] tab = table;
        private int index;
        private Node<K, V> nextNode;
        private Node<K, V> last;
        NodeIterator() { advance(null); }
        private void advance(Node<K, V> from) {
            Node<K, V> e = from == null ? null : from.next;
            while (e == null && tab != null && index < tab.length) e = tab[index++];
            nextNode = e;
        }
        public boolean hasNext() { return nextNode != null; }
        public Node<K, V> next() {
            Node<K, V> e = nextNode;
            if (e == null) throw new NoSuchElementException();
            last = e;
            advance(e);
            return e;
        }
        public void remove() {
            if (last == null) throw new IllegalStateException();
            removeNode(last.key, null);
            last = null;
        }
    }
    private Iterable<Node<K, V>> nodes() { return NodeIterator::new; }

    @Override public Set<Map.Entry<K, V>> entrySet() {
        return new AbstractSet<Map.Entry<K, V>>() {
            public Iterator<Map.Entry<K, V>> iterator() {
                NodeIterator it = new NodeIterator();
                return new Iterator<Map.Entry<K, V>>() {
                    public boolean hasNext() { return it.hasNext(); }
                    public Map.Entry<K, V> next() { return it.next(); }
                    public void remove() { it.remove(); }
                };
            }
            public int size() { return count; }
            public boolean contains(Object o) {
                if (!(o instanceof Map.Entry)) return false;
                Map.Entry<?, ?> e = (Map.Entry<?, ?>) o;
                Object v = e.getKey() == null ? null : get(e.getKey());
                return v != null && v.equals(e.getValue());
            }
            public boolean remove(Object o) {
                if (!(o instanceof Map.Entry)) return false;
                Map.Entry<?, ?> e = (Map.Entry<?, ?>) o;
                return TConcurrentHashMap.this.remove(e.getKey(), e.getValue());
            }
            public void clear() { TConcurrentHashMap.this.clear(); }
        };
    }
    @Override public Set<K> keySet() {
        return new AbstractSet<K>() {
            public Iterator<K> iterator() {
                NodeIterator it = new NodeIterator();
                return new Iterator<K>() {
                    public boolean hasNext() { return it.hasNext(); }
                    public K next() { return it.next().key; }
                    public void remove() { it.remove(); }
                };
            }
            public int size() { return count; }
            public boolean contains(Object o) { return containsKey(o); }
            public boolean remove(Object o) { return TConcurrentHashMap.this.remove(o) != null; }
            public void clear() { TConcurrentHashMap.this.clear(); }
        };
    }
    @Override public Collection<V> values() {
        return new AbstractCollection<V>() {
            public Iterator<V> iterator() {
                NodeIterator it = new NodeIterator();
                return new Iterator<V>() {
                    public boolean hasNext() { return it.hasNext(); }
                    public V next() { return it.next().val; }
                    public void remove() { it.remove(); }
                };
            }
            public int size() { return count; }
            public boolean contains(Object o) { return containsValue(o); }
            public void clear() { TConcurrentHashMap.this.clear(); }
        };
    }
    public Enumeration<K> keys() { Iterator<K> it = keySet().iterator(); return new Enumeration<K>() { public boolean hasMoreElements() { return it.hasNext(); } public K nextElement() { return it.next(); } }; }
    public Enumeration<V> elements() { Iterator<V> it = values().iterator(); return new Enumeration<V>() { public boolean hasMoreElements() { return it.hasNext(); } public V nextElement() { return it.next(); } }; }
}
