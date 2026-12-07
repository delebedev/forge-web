package forge.web.wasm.shim;
/** Fiber stack growth without Arrays.copyOf: when copyOf is classified as suspending, Fiber.push recurses into itself. */
public final class FiberGrow {
    private FiberGrow() { }
    public static int[] copyOf(int[] a, int n) { int[] r = new int[n]; System.arraycopy(a, 0, r, 0, Math.min(a.length, n)); return r; }
    public static long[] copyOf(long[] a, int n) { long[] r = new long[n]; System.arraycopy(a, 0, r, 0, Math.min(a.length, n)); return r; }
    public static float[] copyOf(float[] a, int n) { float[] r = new float[n]; System.arraycopy(a, 0, r, 0, Math.min(a.length, n)); return r; }
    public static double[] copyOf(double[] a, int n) { double[] r = new double[n]; System.arraycopy(a, 0, r, 0, Math.min(a.length, n)); return r; }
    public static Object[] copyOf(Object[] a, int n) { Object[] r = new Object[n]; System.arraycopy(a, 0, r, 0, Math.min(a.length, n)); return r; }
}
