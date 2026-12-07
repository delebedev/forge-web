package org.teavm.classlib.java.util.concurrent;
/** Weakly consistent queue (snapshot iterators): code that iterates while another green thread offers must not see CME. */
public class TConcurrentLinkedQueue<E> extends TLinkedBlockingDeque<E> {
    public TConcurrentLinkedQueue() { }
}
