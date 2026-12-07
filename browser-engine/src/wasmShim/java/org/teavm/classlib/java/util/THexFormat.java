package org.teavm.classlib.java.util;
public final class THexFormat {
    private static final THexFormat I = new THexFormat();
    public static THexFormat of() { return I; }
    public String formatHex(byte[] b) { StringBuilder s = new StringBuilder(); for (byte x : b) { s.append(Character.forDigit((x >> 4) & 15, 16)).append(Character.forDigit(x & 15, 16)); } return s.toString(); }
}
