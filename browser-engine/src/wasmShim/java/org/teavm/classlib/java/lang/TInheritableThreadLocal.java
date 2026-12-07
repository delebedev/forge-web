package org.teavm.classlib.java.lang;

/**
 * Inheriting version: a thread without its own value takes the value last set on any thread (see TThreadLocal).
 * TeaVM 0.17.1's class gives every new thread a fresh initial value; Forge keeps its seeded random
 * source in one, so threads Leyline starts drew from an unseeded stream.
 */
public class TInheritableThreadLocal<T> extends TThreadLocal<T> {
    protected T childValue(T parentValue) {
        return parentValue;
    }
}
