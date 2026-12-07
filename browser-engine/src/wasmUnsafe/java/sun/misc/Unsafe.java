package sun.misc;
/** Absent in the browser: getUnsafe throws, so Guava and protobuf take their safe paths. Methods exist only to link. */
public final class Unsafe {
    public static Unsafe getUnsafe() { throw new SecurityException("no Unsafe"); }
    private static UnsupportedOperationException no() { return new UnsupportedOperationException("Unsafe"); }
    public long objectFieldOffset(java.lang.reflect.Field f) { throw no(); }
    public boolean compareAndSwapObject(Object o, long off, Object e, Object v) { throw no(); }
    public boolean compareAndSwapLong(Object o, long off, long e, long v) { throw no(); }
    public boolean compareAndSwapInt(Object o, long off, int e, int v) { throw no(); }
    public void putObject(Object o, long off, Object v) { throw no(); }
    public void putOrderedObject(Object o, long off, Object v) { throw no(); }
    public Object getAndSetObject(Object o, long off, Object v) { throw no(); }
    public int arrayBaseOffset(Class<?> c) { throw no(); }
    public int arrayIndexScale(Class<?> c) { throw no(); }
    public int getInt(Object o, long off) { throw no(); }
    public void putInt(Object o, long off, int v) { throw no(); }
    public long getLong(Object o, long off) { throw no(); }
    public void putLong(Object o, long off, long v) { throw no(); }
    public byte getByte(Object o, long off) { throw no(); }
    public void putByte(Object o, long off, byte v) { throw no(); }
    public byte getByte(long a) { throw no(); }
    public void putByte(long a, byte v) { throw no(); }
    public Object getObject(Object o, long off) { throw no(); }
    public boolean getBoolean(Object o, long off) { throw no(); }
    public void putBoolean(Object o, long off, boolean v) { throw no(); }
    public float getFloat(Object o, long off) { throw no(); }
    public void putFloat(Object o, long off, float v) { throw no(); }
    public double getDouble(Object o, long off) { throw no(); }
    public void putDouble(Object o, long off, double v) { throw no(); }
    public int getInt(long a) { throw no(); }
    public long getLong(long a) { throw no(); }
    public void copyMemory(Object s, long so, Object d, long doff, long n) { throw no(); }
    public void copyMemory(long s, long d, long n) { throw no(); }
}
