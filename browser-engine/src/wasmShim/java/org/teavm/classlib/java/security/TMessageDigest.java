package org.teavm.classlib.java.security;
/** Stub: reachable only through the catalog-descriptor path, which the Wasm build never runs. */
public abstract class TMessageDigest {
    public static TMessageDigest getInstance(String a) { throw new UnsupportedOperationException("MessageDigest " + a); }
    public abstract void update(byte[] b);
    public abstract byte[] digest();
    public byte[] digest(byte[] b) { update(b); return digest(); }
}
