package forge.web.wasm.shim.openjdk;
import java.util.Comparator;
/** JDK Arrays.sort(Object[]...) semantics (TimSort), patched into TeaVM's TArrays by ShimTransformer. */
public final class JdkSort {
    public static void sort(Object[] a) { ComparableTimSort.sort(a, 0, a.length, null, 0, 0); }
    public static void sort(Object[] a, int from, int to) { check(a.length, from, to); ComparableTimSort.sort(a, from, to, null, 0, 0); }
    @SuppressWarnings({"unchecked", "rawtypes"})
    public static void sort(Object[] a, int from, int to, Comparator c) {
        check(a.length, from, to);
        if (c == null) ComparableTimSort.sort(a, from, to, null, 0, 0); else TimSort.sort(a, from, to, c, null, 0, 0);
    }
    @SuppressWarnings("rawtypes")
    public static void sort(Object[] a, Comparator c) { sort(a, 0, a.length, c); }
    static void check(int len, int from, int to) {
        if (from > to) throw new IllegalArgumentException("fromIndex(" + from + ") > toIndex(" + to + ")");
        if (from < 0) throw new ArrayIndexOutOfBoundsException(from);
        if (to > len) throw new ArrayIndexOutOfBoundsException(to);
    }
}
