package org.teavm.classlib.java.text;
/** Identity normalization (adequate for ASCII card names only). */
public final class TNormalizer {
    public enum Form { NFD, NFC, NFKD, NFKC }
    public static String normalize(CharSequence s, Form f) { return s.toString(); }
    public static boolean isNormalized(CharSequence s, Form f) { return true; }
}
