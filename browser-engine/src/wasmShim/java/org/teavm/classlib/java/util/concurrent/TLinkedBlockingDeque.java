package org.teavm.classlib.java.util.concurrent;

import org.teavm.classlib.java.util.TCollection;
import org.teavm.classlib.java.util.TIterator;
import org.teavm.classlib.java.util.TLinkedList;
import org.teavm.classlib.java.util.TNoSuchElementException;

/** LinkedList-backed, with the JDK's weakly consistent iterators: removing while iterating never throws CME. */
public class TLinkedBlockingDeque<T> extends TLinkedList<T> implements TBlockingDeque<T> {
    public TLinkedBlockingDeque() {
        super();
    }

    public TLinkedBlockingDeque(TCollection<T> coll) {
        super(coll);
    }

    @Override
    public TIterator<T> iterator() {
        return new WeakIt(snapshot(), false);
    }

    @Override
    public TIterator<T> descendingIterator() {
        return new WeakIt(snapshot(), true);
    }

    private Object[] snapshot() {
        Object[] a = new Object[size()];
        int i = 0;
        for (org.teavm.classlib.java.util.TListIterator<T> it = listIterator(0); it.hasNext();) {
            a[i++] = it.next();
        }
        return a;
    }

    private boolean containsIdentity(Object o) {
        for (org.teavm.classlib.java.util.TListIterator<T> it = listIterator(0); it.hasNext();) {
            if (it.next() == o) {
                return true;
            }
        }
        return false;
    }

    private boolean removeIdentity(Object o) {
        for (org.teavm.classlib.java.util.TListIterator<T> it = listIterator(0); it.hasNext();) {
            if (it.next() == o) {
                it.remove();
                return true;
            }
        }
        return false;
    }

    private final class WeakIt implements TIterator<T> {
        final Object[] snap;
        final boolean desc;
        int pos;
        Object next;
        boolean hasNextReady;
        Object last;
        boolean canRemove;

        WeakIt(Object[] snap, boolean desc) {
            this.snap = snap;
            this.desc = desc;
        }

        @Override
        public boolean hasNext() {
            if (hasNextReady) {
                return true;
            }
            while (pos < snap.length) {
                Object c = snap[desc ? snap.length - 1 - pos : pos];
                pos++;
                if (containsIdentity(c)) { // skip elements removed since the snapshot
                    next = c;
                    hasNextReady = true;
                    return true;
                }
            }
            return false;
        }

        @SuppressWarnings("unchecked")
        @Override
        public T next() {
            if (!hasNext()) {
                throw new TNoSuchElementException();
            }
            hasNextReady = false;
            last = next;
            canRemove = true;
            return (T) next;
        }

        @Override
        public void remove() {
            if (!canRemove) {
                throw new IllegalStateException();
            }
            canRemove = false;
            removeIdentity(last);
        }
    }
}
