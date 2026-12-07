package org.tinylog;
final class Sink {
    static boolean enabled(String l) { return l.equals("WARN") || l.equals("ERROR"); }
    static void log(String l, String m) { if (enabled(l)) System.out.println(l + " " + m); }
    static String fmt(String m, Object[] a) { StringBuilder b = new StringBuilder(); int i = 0, k = 0; while (i < m.length()) { int j = m.indexOf("{}", i); if (j < 0 || k >= a.length) { b.append(m, i, m.length()); break; } b.append(m, i, j).append(a[k++]); i = j + 2; } return b.toString(); }
}
