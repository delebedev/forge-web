package org.teavm.classlib.java.text;

/**
 * Canonical decomposition (NFD, and NFKD, which agrees with it here) for the Latin letters with diacritics,
 * U+00C0 to U+017F. That covers every accented character in Forge's card names, which Forge and Leyline fold to
 * match names typed without accents. TeaVM 0.17.1 has no Normalizer. Any other character is left as it is, and
 * composition (NFC, NFKC) is the identity: card names arrive composed and nothing in the engine composes.
 * The table was generated from the Unicode data; the parity gate compares folded catalog names with the JVM.
 */
public final class TNormalizer {
    private TNormalizer() {}

    public enum Form { NFD, NFC, NFKD, NFKC }

    private static final int FIRST = 0xC0;
    /** Decomposition of each character from FIRST, or null when it has none. */
    private static final String[] TABLE = new String[0x180 - FIRST];

    static {
        String pairs = "\u00c0\u0041\u0300|\u00c1\u0041\u0301|\u00c2\u0041\u0302|\u00c3\u0041\u0303|\u00c4\u0041\u0308|\u00c5\u0041\u030a|\u00c7\u0043\u0327|\u00c8\u0045\u0300|\u00c9\u0045\u0301|\u00ca\u0045\u0302|\u00cb\u0045\u0308|\u00cc\u0049\u0300|\u00cd\u0049\u0301|\u00ce\u0049\u0302|\u00cf\u0049\u0308|\u00d1\u004e\u0303|\u00d2\u004f\u0300|\u00d3\u004f\u0301|\u00d4\u004f\u0302|\u00d5\u004f\u0303|\u00d6\u004f\u0308|\u00d9\u0055\u0300|\u00da\u0055\u0301|\u00db\u0055\u0302|\u00dc\u0055\u0308|\u00dd\u0059\u0301|\u00e0\u0061\u0300|\u00e1\u0061\u0301|\u00e2\u0061\u0302|\u00e3\u0061\u0303|\u00e4\u0061\u0308|\u00e5\u0061\u030a|\u00e7\u0063\u0327|\u00e8\u0065\u0300|\u00e9\u0065\u0301|\u00ea\u0065\u0302|\u00eb\u0065\u0308|\u00ec\u0069\u0300|\u00ed\u0069\u0301|\u00ee\u0069\u0302|\u00ef\u0069\u0308|\u00f1\u006e\u0303|\u00f2\u006f\u0300|\u00f3\u006f\u0301|\u00f4\u006f\u0302|\u00f5\u006f\u0303|\u00f6\u006f\u0308|\u00f9\u0075\u0300|\u00fa\u0075\u0301|\u00fb\u0075\u0302|\u00fc\u0075\u0308|\u00fd\u0079\u0301|\u00ff\u0079\u0308|\u0100\u0041\u0304|\u0101\u0061\u0304|\u0102\u0041\u0306|\u0103\u0061\u0306|\u0104\u0041\u0328|\u0105\u0061\u0328|\u0106\u0043\u0301|\u0107\u0063\u0301|\u0108\u0043\u0302|\u0109\u0063\u0302|\u010a\u0043\u0307|\u010b\u0063\u0307|\u010c\u0043\u030c|\u010d\u0063\u030c|\u010e\u0044\u030c|\u010f\u0064\u030c|\u0112\u0045\u0304|\u0113\u0065\u0304|\u0114\u0045\u0306|\u0115\u0065\u0306|\u0116\u0045\u0307|\u0117\u0065\u0307|\u0118\u0045\u0328|\u0119\u0065\u0328|\u011a\u0045\u030c|\u011b\u0065\u030c|\u011c\u0047\u0302|\u011d\u0067\u0302|\u011e\u0047\u0306|\u011f\u0067\u0306|\u0120\u0047\u0307|\u0121\u0067\u0307|\u0122\u0047\u0327|\u0123\u0067\u0327|\u0124\u0048\u0302|\u0125\u0068\u0302|\u0128\u0049\u0303|\u0129\u0069\u0303|\u012a\u0049\u0304|\u012b\u0069\u0304|\u012c\u0049\u0306|\u012d\u0069\u0306|\u012e\u0049\u0328|\u012f\u0069\u0328|\u0130\u0049\u0307|\u0134\u004a\u0302|\u0135\u006a\u0302|\u0136\u004b\u0327|\u0137\u006b\u0327|\u0139\u004c\u0301|\u013a\u006c\u0301|\u013b\u004c\u0327|\u013c\u006c\u0327|\u013d\u004c\u030c|\u013e\u006c\u030c|\u0143\u004e\u0301|\u0144\u006e\u0301|\u0145\u004e\u0327|\u0146\u006e\u0327|\u0147\u004e\u030c|\u0148\u006e\u030c|\u014c\u004f\u0304|\u014d\u006f\u0304|\u014e\u004f\u0306|\u014f\u006f\u0306|\u0150\u004f\u030b|\u0151\u006f\u030b|\u0154\u0052\u0301|\u0155\u0072\u0301|\u0156\u0052\u0327|\u0157\u0072\u0327|\u0158\u0052\u030c|\u0159\u0072\u030c|\u015a\u0053\u0301|\u015b\u0073\u0301|\u015c\u0053\u0302|\u015d\u0073\u0302|\u015e\u0053\u0327|\u015f\u0073\u0327|\u0160\u0053\u030c|\u0161\u0073\u030c|\u0162\u0054\u0327|\u0163\u0074\u0327|\u0164\u0054\u030c|\u0165\u0074\u030c|\u0168\u0055\u0303|\u0169\u0075\u0303|\u016a\u0055\u0304|\u016b\u0075\u0304|\u016c\u0055\u0306|\u016d\u0075\u0306|\u016e\u0055\u030a|\u016f\u0075\u030a|\u0170\u0055\u030b|\u0171\u0075\u030b|\u0172\u0055\u0328|\u0173\u0075\u0328|\u0174\u0057\u0302|\u0175\u0077\u0302|\u0176\u0059\u0302|\u0177\u0079\u0302|\u0178\u0059\u0308|\u0179\u005a\u0301|\u017a\u007a\u0301|\u017b\u005a\u0307|\u017c\u007a\u0307|\u017d\u005a\u030c|\u017e\u007a\u030c|";
        int start = 0;
        while (start < pairs.length()) {
            int end = pairs.indexOf('|', start);
            TABLE[pairs.charAt(start) - FIRST] = pairs.substring(start + 1, end);
            start = end + 1;
        }
    }

    public static String normalize(CharSequence text, Form form) {
        String s = text.toString();
        if (form == Form.NFC || form == Form.NFKC) {
            return s;
        }
        StringBuilder out = null;
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            String d = c >= FIRST && c < 0x180 ? TABLE[c - FIRST] : null;
            if (d != null && out == null) {
                out = new StringBuilder(s.length() + 8).append(s, 0, i);
            }
            if (out != null) {
                if (d != null) {
                    out.append(d);
                } else {
                    out.append(c);
                }
            }
        }
        return out == null ? s : out.toString();
    }

    public static boolean isNormalized(CharSequence text, Form form) {
        return normalize(text, form).contentEquals(text);
    }
}
