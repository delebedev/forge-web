package forge.web.wasm.shim;

import org.teavm.runtime.reflect.ClassInfo;
import org.teavm.runtime.reflect.ClassReflectionInfo;
import org.teavm.runtime.reflect.FieldInfo;
import org.teavm.runtime.reflect.MethodInfo;

/**
 * Copies every Java object of the running module to bytes, and puts the copy into a fresh instance of the same module.
 * A suspended thread is ordinary objects in TeaVM, so a parked engine thread is part of the copy.
 * <p>
 * {@link HeapImageGenerator} writes the native methods and one save, allocate and fill function per class at compile
 * time, from the module's own list of types and globals, so a new class, field or static needs no change here.
 * <p>
 * Nearly everything the engine holds is the card catalog, which every instance builds alike. {@link #keepBase} notes
 * what a fresh instance holds, and a copy has only what changed since: the statics, the base's objects that differ and
 * all newer ones. It loads into an instance whose own base has the same check value, and is refused by any other.
 * <p>
 * The copy has two streams. {@link #TYPES} holds the class of each new object in the order the walk meets it, with an
 * array's length. {@link #DATA} holds the statics, the changed objects of the base, then each new object's fields in
 * that order. Loading allocates everything from the first stream before it fills anything from the second, so cycles
 * and shared objects need no care.
 * <p>
 * While saving, each object's monitor field holds its number. Nothing here may lock, hash or wait until it is put back.
 */
public final class HeapImage {
    private HeapImage() {}

    public static final int TYPES = 0;
    public static final int DATA = 1;

    /** Takes and gives the copy in pieces; {@code read} answers null at the end of a stream. */
    public interface Channel {
        void write(int stream, byte[] bytes, int length);

        byte[] read(int stream);
    }

    private static final int CHUNK = 1 << 16;

    // The generator leaves this class's statics out of the copy.
    /** Milliseconds System.nanoTime runs ahead of the host's clock, so that time goes on from where the copy was taken. */
    private static double clockOffset;
    private static boolean clockHeld;
    private static Channel channel;
    private static byte[] types;
    private static int typesAt;
    private static int typesEnd;
    private static byte[] data;
    private static int dataAt;
    private static int dataEnd;
    /** Every object met so far by number, from 1. The base's stay here, so none of them is ever collected. */
    private static Object[] objects;
    private static int count;

    private static int baseCount;
    private static long baseCheck;
    /** Each base object's monitor field as {@link #mark} answers it, and the flags below. */
    private static byte[] states;
    /** For each base object without a flag, the check value of what it held. */
    private static long[] prints;
    /** A string or its characters: nothing changes those. */
    private static final int FROZEN = 4;
    /** A parked frame's array data: always written. */
    private static final int UNSURE = 8;

    /** What a reference does: number and write what it meets, number it for the base, or look whether it is new. */
    private static final int WRITE = 0;
    private static final int BASE = 1;
    private static final int CHECK = 2;
    private static int mode;
    /** For CHECK: the object differs for certain. */
    private static boolean changed;
    /** For BASE: the object the last reference met for the first time, or 0. */
    private static int metLast;
    private static long print;
    private static byte[] scratch;
    /** The highest object number the filled part of the data has named. */
    private static int named;
    private static int[] classCounts;
    private static String failure;

    // Written by HeapImageGenerator.
    /** The number {@link #mark} left in the object, or whatever 31-bit number its monitor field holds, or -1. */
    private static native int slot(Object object);
    private static native void growMonitors(int capacity);
    /** Keeps the object's monitor field and puts {@code number} there: 0 it was empty, 1 a hash code, 2 a monitor. */
    private static native int mark(Object object, int number);
    private static native void unmark(Object object, int number);
    private static native void dropMonitors();
    private static native int keptHash(int number);
    private static native Object keptMonitor(int number);
    private static native void setHash(Object object, int hash);
    private static native void setMonitor(Object object, Object monitor);
    private static native ClassInfo classOf(Object object);
    private static native int classNumber(ClassInfo cls);
    private static native int classCount();
    private static native ClassInfo classAt(int number);
    private static native int lastPrimitiveArray();
    private static native int lastArray();
    private static native int lastObjectClass();
    private static native void saveFields(Object object, int cls);
    private static native void fillFields(Object object, int cls);
    private static native Object allocate(int cls);
    private static native void saveStatics();
    private static native void fillStatics();
    /** Gives every class of the module its number, for {@link #classNumber} and {@link #classAt}. */
    private static native void listClasses();
    /** Calls {@link #anchor} for every object that an immutable global holds: they exist in every instance. */
    private static native void listAnchors();

    static void anchor(Object object) {
        if (saving) {
            visit(object);
        } else {
            store(object);
        }
    }

    private static boolean saving;

    /** System.nanoTime reads this; {@code now} is the host's clock, which starts again in each worker. */
    static double time(double now) {
        return clockHeld ? 0 : now + clockOffset;
    }

    /** Stops System.nanoTime while an instance builds what its base will hold. The host stops the wall clock. */
    public static void holdClock() {
        clockHeld = true;
    }

    /**
     * Notes what this instance holds now as the base of its copies, and answers the base's check value. Call it once,
     * when nothing runs, in the state every instance of the module reaches.
     */
    public static long keepBase() {
        clockHeld = false;
        listClasses();
        begin(null);
        objects = new Object[1 << 16];
        states = new byte[objects.length];
        long[] all = new long[1 << 16];
        int kept = 0;
        growMonitors(objects.length);
        int text = classNumber(classOf(""));
        saving = true;
        mode = BASE;
        try {
            listAnchors();
            print(0);
            for (int i = 1; i <= count; i++) {
                metLast = 0;
                long value = print(i);
                if (classNumber(classOf(objects[i])) == text && keptMonitor(i) == null) {
                    states[i] |= FROZEN;
                    states[metLast] |= metLast > 0 ? FROZEN : 0;
                }
                if ((states[i] & (FROZEN | UNSURE)) == 0) {
                    if (kept == all.length) {
                        all = java.util.Arrays.copyOf(all, kept + (kept >> 1));
                    }
                    all[kept++] = value;
                }
                baseCheck = (baseCheck ^ value) * PRIME;
                if (i == count) {
                    saveLooseData();
                }
            }
            baseCheck = fold(baseCheck, types, typesAt);
            prints = java.util.Arrays.copyOf(all, kept);
            baseCount = count;
        } finally {
            putBack();
        }
        return baseCheck;
    }

    private static final long PRIME = 0x100000001b3L;

    private static long fold(long value, byte[] bytes, int length) {
        for (int i = 0; i < length; i++) {
            value = (value ^ bytes[i]) * PRIME;
        }
        return value;
    }

    /** The check value of what the object holds; 0 is the statics. */
    private static long print(int number) {
        byte[] out = data;
        int at = dataAt;
        data = scratch;
        dataAt = 0;
        print = number == 0 ? 0 : monitorState(number);
        if (number == 0) {
            saveStatics();
            saveClasses();
            saveTimers();
        } else {
            saveObject(number);
        }
        print = fold(print, data, dataAt);
        data = out;
        dataAt = at;
        return print;
    }

    private static int monitorState(int number) {
        return keptMonitor(number) != null ? 2 : keptHash(number) >= 0 ? 1 : 0;
    }

    private static void begin(Channel to) {
        channel = to;
        failure = null;
        types = new byte[CHUNK + 32];
        typesAt = 0;
        data = new byte[CHUNK + 32];
        dataAt = 0;
        scratch = new byte[CHUNK + 32];
        classCounts = new int[lastObjectClass() + 1];
        count = 0;
        named = 0;
        loose = new Object[16];
        looseCount = 0;
    }

    private static void end() {
        for (int i = baseCount + 1; i <= count; i++) {
            objects[i] = null;
        }
        channel = null;
        loose = null;
        types = null;
        data = null;
        scratch = null;
        dropMonitors();
    }

    /** Saves everything reachable from the statics that differs from the base. Answers how many new objects that is. */
    public static int save(Channel to) {
        begin(to);
        growMonitors(objects.length);
        mode = WRITE;
        saving = true;
        try {
            while (count < baseCount) {
                count++;
                mark(objects[count], count);
            }
            dataFixed((int) baseCheck);
            dataFixed((int) (baseCheck >> 32));
            dataUnsigned(baseCount);
            saveStatics();
            saveClasses();
            saveTimers();
            int last = 0;
            int kept = 0;
            for (int i = 1; i <= baseCount; i++) {
                int state = monitorState(i);
                if ((states[i] & FROZEN) != 0 && state == (states[i] & 3)) {
                    continue;
                }
                if ((states[i] & (FROZEN | UNSURE)) == 0) {
                    changed = false;
                    mode = CHECK;
                    long now = print(i);
                    mode = WRITE;
                    if (now == prints[kept++] && !changed) {
                        continue;
                    }
                }
                dataUnsigned(i - last);
                last = i;
                dataUnsigned(state);
                saveObject(i);
                classCounts[classNumber(classOf(objects[i]))]++;
            }
            dataUnsigned(0);
            saveLooseData();
            for (int i = baseCount + 1; i <= count; i++) {
                saveObject(i);
                if (i == count) {
                    saveLooseData();
                }
            }
            // The end of the object list, then the check values load() compares.
            typeInt(0);
            typeInt(count);
            dataInt(count);
            dataDouble(System.nanoTime() / 1e6);
            channel.write(TYPES, types, typesAt);
            channel.write(DATA, data, dataAt);
            if (failure != null) {
                throw new IllegalStateException(failure);
            }
            return count - baseCount;
        } finally {
            putBack();
        }
    }

    /**
     * Ends a save: gives every object its monitor field back. A Wasm trap skips Java's {@code finally}, so the host
     * calls this after a failed save; it does nothing when the save cleaned up after itself.
     */
    public static void putBack() {
        if (saving) {
            saving = false;
            for (int i = 1; i <= count; i++) {
                unmark(objects[i], i);
            }
            end();
        }
    }

    /** How many objects of class number {@code cls} the last save met; class names are in the build's side file. */
    public static int savedCount(int cls) {
        return cls < classCounts.length ? classCounts[cls] : -1;
    }

    /** Called by the generated code for a JS object it cannot save; the build's side file names the field, negative is a thread's frame. */
    static void foreign(int field) {
        changed = true;
        if (failure == null && mode == WRITE) {
            failure = "a JS object is held by field " + field;
        }
    }

    private static int store(Object object) {
        if (++count >= objects.length) {
            Object[] grown = new Object[objects.length + (objects.length >> 1)];
            System.arraycopy(objects, 0, grown, 0, objects.length);
            objects = grown;
            if (mode == BASE) {
                states = java.util.Arrays.copyOf(states, grown.length);
            }
            if (saving) {
                growMonitors(grown.length);
            }
        }
        objects[count] = object;
        return count;
    }

    /** The object's number, or 0 if it has none yet. */
    private static int known(Object object) {
        int number = slot(object);
        // A hash code looks like a number, but objects[] then holds another object there.
        return number > 0 && number <= count && objects[number] == object ? number : 0;
    }

    private static int visit(Object object) {
        int number = known(object);
        if (number > 0) {
            return number;
        }
        number = store(object);
        int monitor = mark(object, number);
        if (mode == BASE) {
            states[number] = (byte) monitor;
            metLast = number;
        }
        ClassInfo info = classOf(object);
        int cls = classNumber(info);
        int depth = 0;
        while (cls == 0) {
            // An array class made at run time has no number: it is written as its item class and the dimensions over it.
            depth++;
            info = info.itemType();
            cls = classNumber(info);
        }
        if (depth == 0) {
            typeInt(cls * 4 + monitor);
            classCounts[cls]++;
        } else {
            typeInt(3);
            typeInt(depth * 4 + monitor);
            typeInt(cls);
            classCounts[0]++;
        }
        if (depth > 0 || cls <= lastArray()) {
            typeInt(length(object, depth > 0 ? lastArray() : cls));
        }
        return number;
    }

    private static int length(Object array, int cls) {
        if (cls > lastPrimitiveArray()) {
            return ((Object[]) array).length;
        }
        if (array instanceof byte[] a) {
            return a.length;
        }
        if (array instanceof int[] a) {
            return a.length;
        }
        if (array instanceof char[] a) {
            return a.length;
        }
        if (array instanceof long[] a) {
            return a.length;
        }
        if (array instanceof boolean[] a) {
            return a.length;
        }
        if (array instanceof short[] a) {
            return a.length;
        }
        if (array instanceof float[] a) {
            return a.length;
        }
        return ((double[]) array).length;
    }

    private static void saveObject(int number) {
        Object object = objects[number];
        if (keptMonitor(number) != null) {
            dataRef(keptMonitor(number));
        } else {
            int hash = keptHash(number);
            if (hash >= 0) {
                dataFixed(hash);
            }
        }
        int cls = classNumber(classOf(object));
        if (cls > lastArray()) {
            saveFields(object, cls);
        } else if (cls == 0 || cls > lastPrimitiveArray()) {
            Object[] a = (Object[]) object;
            for (int i = 0; i < a.length; i++) {
                dataRef(a[i]);
            }
        } else if (object instanceof byte[] a) {
            for (int at = 0; at < a.length;) {
                int n = Math.min(a.length - at, CHUNK - dataAt);
                System.arraycopy(a, at, data, dataAt, n);
                dataAt += n;
                at += n;
                flushData();
            }
        } else if (object instanceof int[] a) {
            for (int i = 0; i < a.length; i++) {
                dataInt(a[i]);
            }
        } else if (object instanceof char[] a) {
            for (int i = 0; i < a.length; i++) {
                dataUnsigned(a[i]);
            }
        } else if (object instanceof long[] a) {
            for (int i = 0; i < a.length; i++) {
                dataLong(a[i]);
            }
        } else if (object instanceof boolean[] a) {
            for (int i = 0; i < a.length; i++) {
                dataUnsigned(a[i] ? 1 : 0);
            }
        } else if (object instanceof short[] a) {
            for (int i = 0; i < a.length; i++) {
                dataInt(a[i]);
            }
        } else if (object instanceof float[] a) {
            for (int i = 0; i < a.length; i++) {
                dataFloat(a[i]);
            }
        } else {
            double[] a = (double[]) object;
            for (int i = 0; i < a.length; i++) {
                dataDouble(a[i]);
            }
        }
    }

    /** What a class holds besides its statics, for each class and each array class made at run time over it. */
    private static void saveClasses() {
        for (int i = 1; i <= classCount(); i++) {
            ClassInfo cls = classAt(i);
            saveClassObject(cls);
            for (cls = arrayOf(cls); cls != null && classNumber(cls) == 0; cls = arrayOf(cls)) {
                dataUnsigned(1);
                saveClassObject(cls);
            }
            dataUnsigned(0);
        }
    }

    private static void fillClasses() {
        for (int i = 1; i <= classCount(); i++) {
            ClassInfo cls = classAt(i);
            fillClassObject(cls);
            while (dataUnsigned() == 1) {
                cls = cls.arrayType();
                fillClassObject(cls);
            }
        }
    }

    /** The array class over {@code cls} if there is one; {@code ClassInfo.arrayType} would make it. */
    private static native ClassInfo arrayOf(ClassInfo cls);
    private static native void saveClassObject(ClassInfo cls);
    private static native void fillClassObject(ClassInfo cls);

    /**
     * Replaces everything reachable from the statics with the copy. Only for a fresh instance of the same module, with
     * its base kept: what the instance held besides is dropped. Answers the object count.
     */
    public static int load(Channel from) {
        begin(from);
        types = new byte[0];
        typesEnd = 0;
        data = new byte[0];
        dataEnd = 0;
        mode = WRITE;
        count = baseCount;
        try {
            require((dataFixed() & 0xffffffffL | (long) dataFixed() << 32) == baseCheck && dataUnsigned() == baseCount,
                    "the engine or its cards are not the ones the copy was taken with");
            for (;;) {
                int type = typeInt();
                if (type == 0) {
                    break;
                }
                Object object;
                if (type == 3) {
                    type = typeInt();
                    ClassInfo cls = classAt(typeInt());
                    for (int depth = type >> 2; depth > 1; depth--) {
                        cls = cls.arrayType();
                    }
                    object = cls.newArrayInstance(typeInt());
                } else if (type >> 2 <= lastPrimitiveArray()) {
                    object = primitiveArray(classAt(type >> 2).itemType().primitiveKind(), typeInt());
                } else if (type >> 2 <= lastArray()) {
                    object = classAt(type >> 2).itemType().newArrayInstance(typeInt());
                } else {
                    object = allocate(type >> 2);
                }
                store(object);
                noteMonitor(count - baseCount, type & 3);
            }
            require(typeInt() == count, "the object list has another length");
            named = baseCount;
            fillStatics();
            fillClasses();
            fillTimers();
            int number = 0;
            for (int next = dataUnsigned(); next > 0; next = dataUnsigned()) {
                number += next;
                fillObject(number, dataUnsigned());
            }
            if (named == baseCount) {
                fillLooseData();
            }
            for (int i = baseCount + 1; i <= count; i++) {
                int at = i - baseCount;
                fillObject(i, monitors[at >> 4] >> ((at & 15) * 2) & 3);
                if (i == named) {
                    fillLooseData();
                }
            }
            require(dataInt() == count && named == count, "the object data ends elsewhere");
            clockOffset += dataDouble() - System.nanoTime() / 1e6;
            return count - baseCount;
        } finally {
            monitors = null;
            end();
        }
    }

    /** For load: how each new object's monitor field was filled, two bits apiece. */
    private static int[] monitors;

    private static void noteMonitor(int number, int monitor) {
        if (monitors == null || number >> 4 >= monitors.length) {
            int[] grown = new int[monitors == null ? 1 << 12 : monitors.length * 2];
            if (monitors != null) {
                System.arraycopy(monitors, 0, grown, 0, monitors.length);
            }
            monitors = grown;
            noteMonitor(number, monitor);
            return;
        }
        monitors[number >> 4] |= monitor << ((number & 15) * 2);
    }

    private static Object primitiveArray(int kind, int length) {
        return switch (kind) {
            case ClassInfo.PrimitiveKind.BOOLEAN -> new boolean[length];
            case ClassInfo.PrimitiveKind.BYTE -> new byte[length];
            case ClassInfo.PrimitiveKind.SHORT -> new short[length];
            case ClassInfo.PrimitiveKind.CHAR -> new char[length];
            case ClassInfo.PrimitiveKind.INT -> new int[length];
            case ClassInfo.PrimitiveKind.LONG -> new long[length];
            case ClassInfo.PrimitiveKind.FLOAT -> new float[length];
            default -> new double[length];
        };
    }

    private static void fillObject(int number, int monitor) {
        Object object = objects[number];
        switch (monitor) {
            case 2 -> setMonitor(object, dataRef());
            case 1 -> setHash(object, dataFixed());
            default -> setMonitor(object, null);
        }
        int cls = classNumber(classOf(object));
        if (cls > lastArray()) {
            fillFields(object, cls);
        } else if (cls == 0 || cls > lastPrimitiveArray()) {
            Object[] a = (Object[]) object;
            for (int i = 0; i < a.length; i++) {
                a[i] = dataRef();
            }
        } else if (object instanceof byte[] a) {
            for (int at = 0; at < a.length;) {
                fetchData();
                int n = Math.min(a.length - at, dataEnd - dataAt);
                System.arraycopy(data, dataAt, a, at, n);
                dataAt += n;
                at += n;
            }
        } else if (object instanceof int[] a) {
            for (int i = 0; i < a.length; i++) {
                a[i] = dataInt();
            }
        } else if (object instanceof char[] a) {
            for (int i = 0; i < a.length; i++) {
                a[i] = (char) dataUnsigned();
            }
        } else if (object instanceof long[] a) {
            for (int i = 0; i < a.length; i++) {
                a[i] = dataLong();
            }
        } else if (object instanceof boolean[] a) {
            for (int i = 0; i < a.length; i++) {
                a[i] = dataUnsigned() != 0;
            }
        } else if (object instanceof short[] a) {
            for (int i = 0; i < a.length; i++) {
                a[i] = (short) dataInt();
            }
        } else if (object instanceof float[] a) {
            for (int i = 0; i < a.length; i++) {
                a[i] = dataFloat();
            }
        } else {
            double[] a = (double[]) object;
            for (int i = 0; i < a.length; i++) {
                a[i] = dataDouble();
            }
        }
    }

    // A timed wait is a timer of the host's: its delay counts on from where it was when the copy was taken.

    private static native int timerCount();
    private static native int timerId(int index);
    private static native int timerDelay(int index);
    private static native Object timerEvent(int index);
    private static native int timerFunction(int index);
    private static native void setTimer(int id, int delay, Object event, int function);

    private static void saveTimers() {
        int timers = timerCount();
        dataUnsigned(timers);
        for (int i = 0; i < timers; i++) {
            dataInt(timerId(i));
            dataInt(timerDelay(i));
            dataRef(timerEvent(i));
            dataInt(timerFunction(i));
        }
    }

    private static void fillTimers() {
        for (int timers = dataUnsigned(); timers > 0; timers--) {
            setTimer(dataInt(), dataInt(), dataRef(), dataInt());
        }
    }

    // A parked thread's frame keeps each of its references in a holder object (Fiber.PlatformObjectWrapper), and one of
    // those may be the bare data of a Java array. The copy names the array instead, once the walk has met all others.

    private static Object[] loose;
    private static int looseCount;

    private static final int HELD_NOTHING = 0;
    private static final int HELD_OBJECT = 1;
    private static final int HELD_CLASS = 2;
    private static final int HELD_ARRAY_DATA = 3;

    private static native int heldKind(Object holder);
    private static native Object heldObject(Object holder);
    private static native ClassInfo heldClass(Object holder);
    private static native void holdObject(Object holder, Object value);
    private static native void holdClass(Object holder, ClassInfo value);
    private static native boolean holdsDataOf(Object holder, Object array);
    private static native void holdDataOf(Object holder, Object array);
    /** Makes the holder's data the array's own, if it is of the array's kind. */
    private static native boolean adoptData(Object holder, Object array);

    /** A Java array over the data, for when the frame has the only reference to it. */
    private static Object arrayOver(Object holder) {
        Object[] kinds = {
            new Object[0], new byte[0], new int[0], new char[0], new long[0], new boolean[0], new short[0], new float[0],
            new double[0]
        };
        for (Object array : kinds) {
            if (adoptData(holder, array)) {
                return array;
            }
        }
        throw new IllegalStateException("a parked frame holds array data of an unknown kind");
    }

    static void saveHeld(Object holder) {
        int kind = heldKind(holder);
        dataUnsigned(kind);
        if (kind == HELD_OBJECT) {
            dataRef(heldObject(holder));
        } else if (kind == HELD_CLASS) {
            dataClass(heldClass(holder));
        } else if (kind == HELD_ARRAY_DATA) {
            changed = true;
            if (mode != CHECK) {
                addLoose(holder);
            }
        } else if (kind != HELD_NOTHING) {
            foreign(-kind);
        }
    }

    static void fillHeld(Object holder) {
        int kind = dataUnsigned();
        if (kind == HELD_OBJECT) {
            holdObject(holder, dataRef());
        } else if (kind == HELD_CLASS) {
            holdClass(holder, dataClass());
        } else if (kind == HELD_ARRAY_DATA) {
            addLoose(holder);
        }
    }

    private static void addLoose(Object holder) {
        if (looseCount == loose.length) {
            Object[] grown = new Object[looseCount * 2];
            System.arraycopy(loose, 0, grown, 0, looseCount);
            loose = grown;
        }
        loose[looseCount++] = holder;
    }

    private static void saveLooseData() {
        for (int i = 0; i < looseCount; i++) {
            Object array = null;
            for (int k = count; k > 0 && array == null; k--) {
                if (holdsDataOf(loose[i], objects[k])) {
                    array = objects[k];
                }
            }
            if (mode == BASE) {
                states[known(loose[i])] |= UNSURE;
            }
            dataRef(array != null ? array : arrayOver(loose[i]));
        }
        looseCount = 0;
    }

    private static void fillLooseData() {
        for (int i = 0; i < looseCount; i++) {
            holdDataOf(loose[i], dataRef());
        }
        looseCount = 0;
    }

    private static void require(boolean ok, String problem) {
        if (!ok) {
            throw new IllegalStateException("The copy does not fit this module: " + problem);
        }
    }

    private static void typeInt(int value) {
        while ((value & ~0x7f) != 0) {
            types[typesAt++] = (byte) (value | 0x80);
            value >>>= 7;
        }
        types[typesAt++] = (byte) value;
        if (typesAt >= CHUNK) {
            if (mode == BASE) {
                baseCheck = fold(baseCheck, types, typesAt);
            } else {
                channel.write(TYPES, types, typesAt);
            }
            typesAt = 0;
        }
    }

    private static int typeInt() {
        int value = 0;
        for (int shift = 0;; shift += 7) {
            if (typesAt == typesEnd) {
                types = next(TYPES);
                typesAt = 0;
                typesEnd = types.length;
            }
            byte b = types[typesAt++];
            value |= (b & 0x7f) << shift;
            if (b >= 0) {
                return value;
            }
        }
    }

    private static byte[] next(int stream) {
        byte[] bytes;
        do {
            bytes = channel.read(stream);
            require(bytes != null, "it is cut short");
        } while (bytes.length == 0);
        return bytes;
    }

    private static void flushData() {
        if (dataAt >= CHUNK) {
            if (mode == WRITE) {
                channel.write(DATA, data, dataAt);
            } else {
                print = fold(print, data, dataAt);
            }
            dataAt = 0;
        }
    }

    private static void fetchData() {
        if (dataAt == dataEnd) {
            data = next(DATA);
            dataAt = 0;
            dataEnd = data.length;
        }
    }

    private static int dataByte() {
        if (dataAt == dataEnd) {
            fetchData();
        }
        return data[dataAt++];
    }

    // The generated code calls the methods below for each field.

    /** 0 is null, 1 the object met next, and any other its number plus 1. */
    static void dataRef(Object object) {
        if (object == null) {
            dataUnsigned(0);
            return;
        }
        if (mode == CHECK) {
            int number = known(object);
            changed |= number == 0;
            dataUnsigned(number + 1);
            return;
        }
        int before = count;
        int number = visit(object);
        dataUnsigned(number > before && mode == WRITE ? 1 : number + 1);
    }

    static Object dataRef() {
        int number = dataUnsigned();
        if (number == 0) {
            return null;
        }
        return objects[number == 1 ? ++named : number - 1];
    }

    /** A class: its number and how many dimensions of array classes made at run time are over it. */
    static void dataClass(ClassInfo cls) {
        if (cls == null) {
            dataUnsigned(0);
            return;
        }
        int depth = 0;
        while (classNumber(cls) == 0) {
            depth++;
            cls = cls.itemType();
        }
        dataUnsigned(classNumber(cls) * 8 + Math.min(depth, 7));
        if (depth >= 7) {
            dataUnsigned(depth);
        }
    }

    static ClassInfo dataClass() {
        int number = dataUnsigned();
        if (number == 0) {
            return null;
        }
        ClassInfo cls = classAt(number >> 3);
        int depth = number & 7;
        if (depth == 7) {
            depth = dataUnsigned();
        }
        while (depth-- > 0) {
            cls = cls.arrayType();
        }
        return cls;
    }

    // What java.lang.reflect.Method, Constructor and Field stand for: an entry of a class's own list, which every
    // instance builds alike. The last class found is tried first, since a class keeps all its methods together.

    private static int reflected;

    static void dataMethod(MethodInfo method) {
        if (method == null) {
            dataUnsigned(0);
            return;
        }
        for (int tried = 0; tried < classCount(); tried++) {
            reflected = reflected % classCount() + 1;
            ClassReflectionInfo info = classAt(reflected).reflection();
            int methods = info == null ? 0 : info.methodCount();
            for (int i = 0; i < methods; i++) {
                if (info.method(i) == method) {
                    dataUnsigned(reflected);
                    dataUnsigned(i);
                    reflected--;
                    return;
                }
            }
        }
        throw new IllegalStateException("a method belongs to no class");
    }

    static MethodInfo dataMethod() {
        int cls = dataUnsigned();
        return cls == 0 ? null : classAt(cls).reflection().method(dataUnsigned());
    }

    static void dataField(FieldInfo field) {
        if (field == null) {
            dataUnsigned(0);
            return;
        }
        for (int tried = 0; tried < classCount(); tried++) {
            reflected = reflected % classCount() + 1;
            ClassReflectionInfo info = classAt(reflected).reflection();
            int fields = info == null ? 0 : info.fieldCount();
            for (int i = 0; i < fields; i++) {
                if (info.field(i) == field) {
                    dataUnsigned(reflected);
                    dataUnsigned(i);
                    reflected--;
                    return;
                }
            }
        }
        throw new IllegalStateException("a field belongs to no class");
    }

    static FieldInfo dataField() {
        int cls = dataUnsigned();
        return cls == 0 ? null : classAt(cls).reflection().field(dataUnsigned());
    }

    static void dataUnsigned(int value) {
        while ((value & ~0x7f) != 0) {
            data[dataAt++] = (byte) (value | 0x80);
            value >>>= 7;
        }
        data[dataAt++] = (byte) value;
        if (dataAt >= CHUNK) {
            flushData();
        }
    }

    static int dataUnsigned() {
        int value = 0;
        for (int shift = 0;; shift += 7) {
            int b = dataByte();
            value |= (b & 0x7f) << shift;
            if (b >= 0) {
                return value;
            }
        }
    }

    static void dataInt(int value) {
        dataUnsigned(value << 1 ^ value >> 31);
    }

    static int dataInt() {
        int value = dataUnsigned();
        return value >>> 1 ^ -(value & 1);
    }

    /** Four bytes: a hash code or a float uses them all. */
    static void dataFixed(int value) {
        data[dataAt] = (byte) value;
        data[dataAt + 1] = (byte) (value >> 8);
        data[dataAt + 2] = (byte) (value >> 16);
        data[dataAt + 3] = (byte) (value >> 24);
        dataAt += 4;
        if (dataAt >= CHUNK) {
            flushData();
        }
    }

    static int dataFixed() {
        return dataByte() & 0xff | (dataByte() & 0xff) << 8 | (dataByte() & 0xff) << 16 | dataByte() << 24;
    }

    static void dataLong(long value) {
        value = value << 1 ^ value >> 63;
        while ((value & ~0x7fL) != 0) {
            data[dataAt++] = (byte) (value | 0x80);
            value >>>= 7;
        }
        data[dataAt++] = (byte) value;
        if (dataAt >= CHUNK) {
            flushData();
        }
    }

    static long dataLong() {
        long value = 0;
        for (int shift = 0;; shift += 7) {
            int b = dataByte();
            value |= (long) (b & 0x7f) << shift;
            if (b >= 0) {
                return value >>> 1 ^ -(value & 1);
            }
        }
    }

    static void dataFloat(float value) {
        dataFixed(Float.floatToRawIntBits(value));
    }

    static float dataFloat() {
        return Float.intBitsToFloat(dataFixed());
    }

    static void dataDouble(double value) {
        long bits = Double.doubleToRawLongBits(value);
        dataFixed((int) bits);
        dataFixed((int) (bits >> 32));
    }

    static double dataDouble() {
        long low = dataFixed() & 0xffffffffL;
        return Double.longBitsToDouble(low | (long) dataFixed() << 32);
    }

}
