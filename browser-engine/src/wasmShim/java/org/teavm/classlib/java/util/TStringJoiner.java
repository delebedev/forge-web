package org.teavm.classlib.java.util;
public final class TStringJoiner {
    private final String d, p, s; private StringBuilder b; private String empty;
    public TStringJoiner(CharSequence d) { this(d, "", ""); }
    public TStringJoiner(CharSequence d, CharSequence p, CharSequence s) { this.d = d.toString(); this.p = p.toString(); this.s = s.toString(); empty = this.p + this.s; }
    public TStringJoiner setEmptyValue(CharSequence e) { empty = e.toString(); return this; }
    public TStringJoiner add(CharSequence x) { if (b == null) b = new StringBuilder(p); else b.append(d); b.append(x); return this; }
    public int length() { return toString().length(); }
    public String toString() { return b == null ? empty : b + s; }
}
