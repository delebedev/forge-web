package org.teavm.classlib.java.util.concurrent;
public class TCompletionException extends RuntimeException {
    public TCompletionException() { }
    public TCompletionException(String m) { super(m); }
    public TCompletionException(String m, Throwable c) { super(m, c); }
    public TCompletionException(Throwable c) { super(c); }
}
