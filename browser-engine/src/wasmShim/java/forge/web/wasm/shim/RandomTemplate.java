package forge.web.wasm.shim;
/**
 * Template whose nextInt(int) body (the JDK legacy algorithm) is copied into TeaVM's TRandom. Never instantiated.
 *
 * <p>The body is the algorithm that the API documentation of {@code java.util.Random.nextInt(int)} specifies,
 * as OpenJDK 17 implements it (GNU General Public License, version 2 only, with the Classpath Exception;
 * see {@code openjdk/NOTICE.md} beside this package).
 */
class RandomTemplate extends java.util.Random {
    @Override public int nextInt(int bound) {
        if (bound <= 0) throw new IllegalArgumentException("bound must be positive");
        int r = next(31);
        int m = bound - 1;
        if ((bound & m) == 0) return (int) ((bound * (long) r) >> 31);
        for (int u = r; u - (r = u % bound) + m < 0; u = next(31)) { }
        return r;
    }
}
