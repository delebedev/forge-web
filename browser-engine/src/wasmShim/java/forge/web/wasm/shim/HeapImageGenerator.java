package forge.web.wasm.shim;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.IdentityHashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.function.Consumer;
import org.teavm.backend.wasm.TeaVMWasmGCHost;
import org.teavm.backend.wasm.generate.classes.WasmGCClassInfo;
import org.teavm.backend.wasm.generate.classes.WasmGCClassInfoProvider;
import org.teavm.backend.wasm.intrinsics.WasmGCCodeGenContext;
import org.teavm.backend.wasm.intrinsics.WasmGCCodeGenRegistry;
import org.teavm.backend.wasm.model.WasmArray;
import org.teavm.backend.wasm.model.WasmField;
import org.teavm.backend.wasm.model.WasmFunction;
import org.teavm.backend.wasm.model.WasmFunctionType;
import org.teavm.backend.wasm.model.WasmGlobal;
import org.teavm.backend.wasm.model.WasmLocal;
import org.teavm.backend.wasm.model.WasmNumType;
import org.teavm.backend.wasm.model.WasmPackedType;
import org.teavm.backend.wasm.model.WasmStorageType;
import org.teavm.backend.wasm.model.WasmStructure;
import org.teavm.backend.wasm.model.WasmType;
import org.teavm.backend.wasm.model.instruction.WasmArrayNewFixed;
import org.teavm.backend.wasm.model.instruction.WasmInstruction;
import org.teavm.backend.wasm.model.instruction.WasmIntBinaryOperation;
import org.teavm.backend.wasm.model.instruction.WasmIntType;
import org.teavm.backend.wasm.model.instruction.WasmSignedType;
import org.teavm.backend.wasm.model.instruction.WasmInstructionBuilder;
import org.teavm.backend.wasm.model.instruction.WasmNullConstant;
import org.teavm.backend.wasm.model.instruction.WasmStructNew;
import org.teavm.dependency.AbstractDependencyListener;
import org.teavm.dependency.DependencyAgent;
import org.teavm.dependency.MethodDependency;
import org.teavm.model.ElementModifier;
import org.teavm.model.MethodReader;
import org.teavm.model.MethodReference;
import org.teavm.model.ValueType;
import org.teavm.runtime.reflect.ClassInfo;
import org.teavm.runtime.reflect.FieldInfo;
import org.teavm.runtime.reflect.MethodInfo;
import org.teavm.vm.spi.TeaVMHost;
import org.teavm.vm.spi.TeaVMPlugin;

/**
 * Writes the part of {@link HeapImage} that depends on the module: how to save, allocate and fill each class, and
 * which statics there are. It runs after TeaVM has generated everything else and reads the finished module's types
 * and globals, so nothing can be missed by a list kept by hand: a field or static of a kind it does not know fails
 * the build with its name.
 */
public final class HeapImageGenerator extends AbstractDependencyListener implements TeaVMPlugin {
    private static final String IMAGE = HeapImage.class.getName();
    /** Import module of the functions the host provides, see heap-image.ts. */
    static final String HOST = "forgeHeapImage";

    @Override
    public void install(TeaVMHost host) {
        TeaVMWasmGCHost wasm = host.getExtension(TeaVMWasmGCHost.class);
        if (wasm != null) {
            host.add(this);
            wasm.contributeToCodeGen((context, registry) -> {
                if (used) {
                    new Generator(context, registry).contribute(helpers);
                }
            });
        }
    }

    private boolean used;
    private final List<MethodReader> helpers = new ArrayList<>();

    /** Keeps the methods only generated code calls. */
    @Override
    public void methodReached(DependencyAgent agent, MethodDependency method) {
        if (used || !method.getReference().getClassName().equals(IMAGE)) {
            return;
        }
        used = true;
        for (MethodReader helper : agent.getClassSource().get(IMAGE).getMethods()) {
            if (helper.hasModifier(ElementModifier.STATIC) && !helper.getName().startsWith("<")) {
                helpers.add(helper);
                agent.linkMethod(helper.getReference()).use();
            }
        }
    }

    private static final class Generator {
        private final WasmGCCodeGenContext context;
        private final WasmGCCodeGenRegistry registry;
        private final Map<String, WasmFunction> functions = new LinkedHashMap<>();
        private final WasmStructure objectStruct;
        private final WasmType.CompositeReference objectType;
        private final WasmStructure classStruct;
        private final int numberField;
        private WasmFunction functionNumber;
        private WasmFunction functionAt;
        private WasmFunction createWeakRef;
        private WasmFunction deref;
        private WasmFunction queueOf;
        private final Map<String, WasmFunction> timers = new LinkedHashMap<>();
        private WasmFunction createStringRef;
        private WasmFunction stringDeref;
        private final List<String> problems = new ArrayList<>();
        private final List<String> notes = new ArrayList<>();

        Generator(WasmGCCodeGenContext context, WasmGCCodeGenRegistry registry) {
            this.context = context;
            this.registry = registry;
            objectStruct = context.classInfoProvider().getClassInfo("java.lang.Object").getStructure();
            objectType = objectStruct.getReference();
            classStruct = context.classInfoProvider().reflectionTypes().classInfo().structure();
            // A class's number, which TeaVM's ClassInfo has no room for.
            List<WasmField> fields = classStruct.getFields();
            numberField = fields.size();
            fields.add(new WasmField(WasmType.INT32, "imageNumber"));
        }

        void contribute(List<MethodReader> helpers) {
            registry.bodyIntrinsics().registerIntrinsic(IMAGE, (method, function) -> {}, helpers.stream()
                    .filter(m -> m.hasModifier(ElementModifier.NATIVE)).map(MethodReader::getName).toArray(String[]::new));
            for (MethodReader helper : helpers) {
                String key = helper.getName() + helper.getDescriptor().signatureToString();
                functions.put(key, context.functions().forStaticMethod(helper.getReference()));
            }
            WasmType weak = context.typeMapper().mapType(ValueType.object("java.lang.ref.WeakReference"));
            WasmType queue = context.typeMapper().mapType(ValueType.object("java.lang.ref.ReferenceQueue"));
            WasmType string = context.typeMapper().mapType(ValueType.object("java.lang.String"));
            functionNumber = imported(HOST, "functionNumber", WasmType.INT32, WasmType.FUNC);
            functionAt = imported(HOST, "functionAt", WasmType.FUNC, WasmType.INT32);
            createWeakRef = imported("teavm", "createWeakRef", WasmType.EXTERN, objectType, weak, queue);
            deref = imported("teavm", "deref", objectType, WasmType.EXTERN);
            queueOf = imported(HOST, "queueOf", objectType, WasmType.EXTERN);
            for (String name : List.of("timerCount", "timerId", "timerDelay", "timerEvent", "timerFunction", "setTimer")) {
                WasmFunctionType type = functions.entrySet().stream().filter(e -> e.getKey().startsWith(name + "("))
                        .findFirst().orElseThrow().getValue().getType();
                timers.put(name, imported(HOST, name, type.getReturnTypes().isEmpty() ? null
                        : type.getReturnTypes().get(0), type.getParameterTypes().toArray(WasmType[]::new)));
            }
            createStringRef = imported("teavm", "createStringWeakRef", WasmType.EXTERN, string, objectType);
            stringDeref = imported("teavm", "stringDeref", string, WasmType.EXTERN);
            // Runs in the module's initializer, when every other type, global and function exists.
            context.initializerRegistry().register(initializer -> generate());
        }

        private WasmFunction imported(String module, String name, WasmType result, WasmType... parameters) {
            WasmFunction function = new WasmFunction(context.functionTypes().of(result, parameters));
            function.setName(context.names().topLevel("heapImage@" + name));
            function.setImportModule(module);
            function.setImportName(name);
            context.module().functions.add(function);
            return function;
        }

        private WasmFunction helper(String signature) {
            WasmFunction function = functions.get(signature);
            if (function == null) {
                throw new IllegalStateException("HeapImage has no " + signature + ", only " + functions.keySet());
            }
            return function;
        }

        /** The one native method of that name; its parameters are declared here. */
        private WasmFunction nativeMethod(String name) {
            WasmFunction function = functions.entrySet().stream().filter(e -> e.getKey().startsWith(name + "("))
                    .findFirst().orElseThrow(() -> new IllegalStateException("HeapImage has no " + name)).getValue();
            for (WasmType type : function.getType().getParameterTypes()) {
                function.add(new WasmLocal(type));
            }
            return function;
        }

        private WasmFunction function(String name, WasmType result, WasmType... parameters) {
            WasmFunction function = new WasmFunction(context.functionTypes().of(result, parameters));
            function.setName(context.names().topLevel("heapImage@" + name));
            for (WasmType type : parameters) {
                function.add(new WasmLocal(type));
            }
            context.module().functions.add(function);
            return function;
        }

        private static WasmLocal parameter(WasmFunction function, int index) {
            return function.getLocalVariables().get(index);
        }

        private static WasmInstructionBuilder body(WasmFunction function) {
            return function.getBody().builder();
        }

        private void generate() {
            generateMonitors();
            generateClasses();
            generateStatics();
            generateHolders();
            timers.forEach((name, imported) -> {
                WasmFunction function = nativeMethod(name);
                WasmInstructionBuilder b = body(function);
                function.getLocalVariables().forEach(b::getLocal);
                b.call(imported);
            });
            // Every function a reference can name, so the host can give one back by its number.
            Set<WasmFunction> table = new LinkedHashSet<>(context.module().getFunctionTable());
            context.module().functions.stream().filter(WasmFunction::isReferenced).forEach(table::add);
            context.module().getFunctionTable().clear();
            context.module().getFunctionTable().addAll(table);
            notes.add("function table\t" + table.size());
            problems.forEach(problem -> notes.add("problem\t" + problem));
            writeNotes();
            if (!problems.isEmpty()) {
                throw new IllegalStateException("The heap image cannot save " + problems.size()
                        + " fields or statics; teach " + HeapImageGenerator.class.getName() + " their kind:\n"
                        + String.join("\n", problems.subList(0, Math.min(200, problems.size()))));
            }
        }

        private void writeNotes() {
            String file = System.getProperty("forge.wasm.heapImageNotes");
            if (file != null) {
                try {
                    Files.write(Path.of(file), notes);
                } catch (IOException e) {
                    throw new UncheckedIOException(e);
                }
            }
        }

        // The monitor field of every object, and a copy of it while the object carries its number.

        private void generateMonitors() {
            int monitorField = WasmGCClassInfoProvider.MONITOR_FIELD_OFFSET;
            WasmStorageType stored = objectStruct.getFields().get(monitorField).getType();
            WasmType.Reference monitorType = (WasmType.Reference) stored.asUnpackedType();
            WasmType.Reference i31 = WasmType.SpecialReferenceKind.I31.asNonNullType();
            WasmArray array = new WasmArray(context.names().topLevel("heapImage@Monitors"), stored);
            context.module().types.add(array);
            WasmGlobal kept = new WasmGlobal(context.names().topLevel("heapImage@monitors"), array.getReference());
            kept.getInitialValue().add(new WasmNullConstant(array.getReference()));
            context.module().globals.add(kept);
            own.add(kept);

            WasmFunction slot = nativeMethod("slot");
            hashOr(body(slot), monitorType, slot, b -> b.getLocal(parameter(slot, 0)).structGet(objectStruct, monitorField));
            WasmFunction keptHash = nativeMethod("keptHash");
            hashOr(body(keptHash), monitorType, keptHash,
                    b -> b.getGlobal(kept).getLocal(parameter(keptHash, 0)).arrayGet(array));

            WasmFunction grow = nativeMethod("growMonitors");
            WasmLocal grown = new WasmLocal(array.getReference());
            grow.add(grown);
            WasmInstructionBuilder b = body(grow);
            b.getLocal(parameter(grow, 0)).arrayNewDefault(array).setLocal(grown);
            WasmInstructionBuilder copy = b.block();
            copy.getGlobal(kept).isNull().branch(copy);
            copy.getLocal(grown).i32Const(0).getGlobal(kept).i32Const(0).getGlobal(kept).arrayLength()
                    .arrayCopy(array, array);
            b.getLocal(grown).setGlobal(kept);

            body(nativeMethod("dropMonitors")).nullConst(array.getReference()).setGlobal(kept);

            WasmFunction mark = nativeMethod("mark");
            WasmLocal old = new WasmLocal(monitorType);
            mark.add(old);
            b = body(mark);
            b.getLocal(parameter(mark, 0)).structGet(objectStruct, monitorField).setLocal(old);
            b.getGlobal(kept).getLocal(parameter(mark, 1)).getLocal(old).arraySet(array);
            b.getLocal(parameter(mark, 0)).getLocal(parameter(mark, 1)).i31Ref().structSet(objectStruct, monitorField);
            // 0 empty, 1 a hash code, 2 a monitor: (not null) * 2 - (is a hash code)
            b.getLocal(old).isNull().negate().i32Const(1).intBinary(WasmIntType.INT32, WasmIntBinaryOperation.SHL);
            b.getLocal(old).test(i31).intBinary(WasmIntType.INT32, WasmIntBinaryOperation.SUB);

            WasmFunction unmark = nativeMethod("unmark");
            body(unmark).getLocal(parameter(unmark, 0)).getGlobal(kept).getLocal(parameter(unmark, 1)).arrayGet(array)
                    .structSet(objectStruct, monitorField);

            WasmFunction keptMonitor = nativeMethod("keptMonitor");
            b = body(keptMonitor);
            WasmInstructionBuilder isHash = b.block();
            isHash.getGlobal(kept).getLocal(parameter(keptMonitor, 0)).arrayGet(array).test(i31).branch(isHash);
            isHash.getGlobal(kept).getLocal(parameter(keptMonitor, 0)).arrayGet(array).cast(objectType).return_();
            b.nullConst(objectType);

            WasmFunction setHash = nativeMethod("setHash");
            body(setHash).getLocal(parameter(setHash, 0)).getLocal(parameter(setHash, 1)).i31Ref()
                    .structSet(objectStruct, monitorField);
            WasmFunction setMonitor = nativeMethod("setMonitor");
            b = body(setMonitor).getLocal(parameter(setMonitor, 0)).getLocal(parameter(setMonitor, 1));
            if (monitorType instanceof WasmType.CompositeReference) {
                b.cast(monitorType);
            }
            b.structSet(objectStruct, monitorField);
        }

        /** Answers the 31-bit number {@code value} leaves, or -1 when it is something else. */
        private void hashOr(WasmInstructionBuilder body, WasmType type, WasmFunction function,
                Consumer<WasmInstructionBuilder> value) {
            WasmType.Reference i31 = WasmType.SpecialReferenceKind.I31.asNonNullType();
            WasmLocal local = new WasmLocal(type);
            function.add(local);
            WasmInstructionBuilder block = body.block(WasmType.INT32);
            value.accept(block);
            block.setLocal(local).i32Const(-1).getLocal(local).test(i31).negate().branch(block).drop()
                    .getLocal(local).cast(i31).i31Get(WasmSignedType.UNSIGNED);
        }

        // Classes.

        private final Set<WasmGlobal> own = new LinkedHashSet<>();
        private final Map<WasmStructure, WasmFunction> saves = new IdentityHashMap<>();
        private final Map<WasmStructure, WasmFunction> fills = new IdentityHashMap<>();
        private final Map<WasmStructure, String> structureNames = new IdentityHashMap<>();

        @SuppressWarnings("unchecked")
        private List<WasmGCClassInfo> classes() {
            try {
                var field = context.classInfoProvider().getClass().getDeclaredField("classInfoMap");
                field.setAccessible(true);
                return new ArrayList<>(((Map<ValueType, WasmGCClassInfo>) field.get(context.classInfoProvider())).values());
            } catch (ReflectiveOperationException | RuntimeException e) {
                throw new IllegalStateException("Cannot read TeaVM's class list; TeaVM changed, update "
                        + HeapImageGenerator.class.getName(), e);
            }
        }

        private void generateClasses() {
            List<WasmGCClassInfo> primitives = new ArrayList<>();
            List<WasmGCClassInfo> arrays = new ArrayList<>();
            List<WasmGCClassInfo> objects = new ArrayList<>();
            List<WasmGCClassInfo> others = new ArrayList<>();
            for (WasmGCClassInfo info : classes()) {
                if (info.isHeapStructure()) {
                    continue;
                }
                if (info.getValueType() instanceof ValueType.Object && info.getStructure() != null) {
                    structureNames.putIfAbsent(info.getStructure(), info.getValueType().toString());
                }
                if (info.getPointer() == null) {
                    continue;
                }
                if (info.getValueType() instanceof ValueType.Array array) {
                    (array.getItemType() instanceof ValueType.Primitive ? primitives : arrays).add(info);
                } else if (info.getStructure() != null && info.getVirtualTablePointer() != null
                        && objectStruct.isSupertypeOf(info.getStructure())) {
                    objects.add(info);
                } else {
                    others.add(info);
                }
            }
            List<WasmGCClassInfo> numbered = new ArrayList<>(primitives);
            numbered.addAll(arrays);
            int lastArray = numbered.size();
            numbered.addAll(objects);
            int lastObject = numbered.size();
            numbered.addAll(others);
            body(nativeMethod("lastPrimitiveArray")).i32Const(primitives.size());
            body(nativeMethod("lastArray")).i32Const(lastArray);
            body(nativeMethod("lastObjectClass")).i32Const(lastObject);
            for (int i = 0; i < numbered.size(); i++) {
                notes.add("class\t" + (i + 1) + "\t" + numbered.get(i).getValueType());
            }

            WasmFunctionType saveType = context.functionTypes().of(null, objectType);
            WasmFunctionType allocateType = context.functionTypes().of(objectType);
            List<WasmFunction> table = context.module().getFunctionTable();
            for (WasmGCClassInfo info : objects) {
                table.add(save(info.getStructure()));
                table.add(fill(info.getStructure()));
                table.add(allocate(info));
            }
            dispatch("saveFields", saveType, lastArray, 0);
            dispatch("fillFields", saveType, lastArray, 1);
            WasmFunction allocate = nativeMethod("allocate");
            index(body(allocate), parameter(allocate, 0), lastArray, 2).callIndirect(allocateType);

            generateClassList(numbered.stream().map(WasmGCClassInfo::getPointer).toList());

            WasmFunction classOf = nativeMethod("classOf");
            body(classOf).getLocal(parameter(classOf, 0)).structGet(objectStruct, WasmGCClassInfoProvider.VT_FIELD_OFFSET)
                    .structGet(vtable(), WasmGCClassInfoProvider.CLASS_FIELD_OFFSET);
            WasmFunction classNumber = nativeMethod("classNumber");
            body(classNumber).getLocal(parameter(classNumber, 0)).structGet(classStruct, numberField);

            // The parts of a ClassInfo that change while the module runs.
            var struct = context.classInfoProvider().reflectionTypes().classInfo();
            WasmFunction arrayOf = nativeMethod("arrayOf");
            body(arrayOf).getLocal(parameter(arrayOf, 0)).structGet(classStruct, struct.arrayTypeIndex());
            WasmFunction saveClass = nativeMethod("saveClassObject");
            WasmFunction fillClass = nativeMethod("fillClassObject");
            Set<Integer> changing = new LinkedHashSet<>();
            changing.add(struct.classObjectIndex());
            changing.add(struct.initializerIndex());
            for (int field : changing) {
                if (field >= 0) {
                    WasmType type = classStruct.getFields().get(field).getUnpackedType();
                    WasmInstructionBuilder b = body(saveClass).getLocal(parameter(saveClass, 0)).structGet(classStruct, field);
                    saveValue(b, classStruct.getFields().get(field).getType(), "class info field " + field);
                    b = body(fillClass).getLocal(parameter(fillClass, 0));
                    fillValue(b, type, "class info field " + field);
                    b.structSet(classStruct, field);
                }
            }
            if (struct.enumConstantsIndex() >= 0) {
                // A cache of the enum's statics; a fresh module's may hold objects the copy replaces.
                body(fillClass).getLocal(parameter(fillClass, 0)).nullConst(struct.enumConstantsType().getReference())
                        .structSet(classStruct, struct.enumConstantsIndex());
            }
        }

        private void generateClassList(List<WasmGlobal> classes) {
            WasmArray array = new WasmArray(context.names().topLevel("heapImage@Classes"),
                    classStruct.getReference().asStorage());
            context.module().types.add(array);
            WasmGlobal list = new WasmGlobal(context.names().topLevel("heapImage@classes"), array.getReference());
            list.getInitialValue().add(new WasmNullConstant(array.getReference()));
            context.module().globals.add(list);
            own.add(list);
            body(nativeMethod("classCount")).i32Const(classes.size());
            WasmFunction classAt = nativeMethod("classAt");
            body(classAt).getGlobal(list).getLocal(parameter(classAt, 0)).arrayGet(array);
            WasmFunction listAll = nativeMethod("listClasses");
            WasmInstructionBuilder b = body(listAll);
            WasmInstructionBuilder once = b.block();
            once.getGlobal(list).isNull().negate().branch(once);
            once.i32Const(classes.size() + 1).arrayNewDefault(array).setGlobal(list);
            for (int from = 0; from < classes.size(); from += 1000) {
                WasmFunction part = function("listClasses" + from, null);
                WasmInstructionBuilder add = body(part);
                for (int i = from; i < Math.min(classes.size(), from + 1000); i++) {
                    add.getGlobal(list).i32Const(i + 1).getGlobal(classes.get(i)).arraySet(array);
                    add.getGlobal(classes.get(i)).i32Const(i + 1).structSet(classStruct, numberField);
                }
                once.call(part);
            }
        }

        private WasmStructure vtable() {
            var type = (WasmType.CompositeReference) objectStruct.getFields()
                    .get(WasmGCClassInfoProvider.VT_FIELD_OFFSET).getUnpackedType();
            return (WasmStructure) type.composite;
        }

        private void dispatch(String method, WasmFunctionType type, int lastArray, int offset) {
            WasmFunction function = nativeMethod(method);
            index(body(function).getLocal(parameter(function, 0)), parameter(function, 1), lastArray, offset)
                    .callIndirect(type);
        }

        private static WasmInstructionBuilder index(WasmInstructionBuilder b, WasmLocal cls, int lastArray, int offset) {
            return b.getLocal(cls).i32Const(3).intBinary(WasmIntType.INT32, WasmIntBinaryOperation.MUL)
                    .i32Const(offset - 3 * (lastArray + 1)).intBinary(WasmIntType.INT32, WasmIntBinaryOperation.ADD);
        }

        /** Calls {@code target} with each global, in functions small enough for the engine's compiler. */
        private void chunked(WasmFunction function, String name, List<WasmGlobal> globals, WasmFunction target) {
            for (int from = 0; from < globals.size(); from += 1000) {
                WasmFunction part = function(name + from, null);
                WasmInstructionBuilder b = body(part);
                for (WasmGlobal global : globals.subList(from, Math.min(globals.size(), from + 1000))) {
                    b.getGlobal(global).call(target);
                }
                body(function).call(part);
            }
        }

        private WasmFunction allocate(WasmGCClassInfo info) {
            WasmFunction function = function("allocate." + info.getValueType(), objectType);
            WasmLocal result = new WasmLocal(info.getType());
            function.add(result);
            body(function).structNewDefault(info.getStructure()).setLocal(result)
                    .getLocal(result).getGlobal(info.getVirtualTablePointer())
                    .structSet(objectStruct, WasmGCClassInfoProvider.VT_FIELD_OFFSET)
                    .getLocal(result);
            return function;
        }

        private int ownFields(WasmStructure structure) {
            return structure.getSupertype() == null ? WasmGCClassInfoProvider.CUSTOM_FIELD_OFFSETS
                    : structure.getSupertype().getFields().size();
        }

        private WasmFunction save(WasmStructure structure) {
            WasmFunction function = saves.get(structure);
            if (function != null) {
                return function;
            }
            String name = structureNames.getOrDefault(structure, structure.getName());
            function = function("save." + name, null, objectType);
            saves.put(structure, function);
            WasmInstructionBuilder b = body(function);
            if (structure.getSupertype() != null && structure != objectStruct) {
                WasmFunction parent = save(structure.getSupertype());
                b.getLocal(parameter(function, 0)).call(parent);
            }
            List<WasmField> fields = structure.getFields();
            int from = structure == objectStruct ? fields.size() : ownFields(structure);
            if (from < fields.size()) {
                WasmLocal self = new WasmLocal(structure.getReference());
                function.add(self);
                b.getLocal(parameter(function, 0)).cast(structure.getReference()).setLocal(self);
                for (int i = from; i < fields.size(); i++) {
                    WasmField field = fields.get(i);
                    String where = name + "." + field.getName();
                    if (is(HOLDER, name)) {
                        b.getLocal(self).call(helper("saveHeld" + sig(Object.class, void.class)));
                    } else if (field.getUnpackedType() == WasmType.EXTERN || field.getUnpackedType() == WasmType.EXN) {
                        // EXN: a frame parked inside a finally block, with the exception it will throw on.
                        saveForeign(function, b, self, structure, i, where);
                    } else {
                        b.getLocal(self);
                        read(b, structure, i);
                        saveValue(b, field.getType(), where);
                    }
                }
            }
            return function;
        }

        private static void read(WasmInstructionBuilder b, WasmStructure structure, int field) {
            if (structure.getFields().get(field).getType() instanceof WasmStorageType.Packed packed) {
                b.structGet(structure, field,
                        packed.type == WasmPackedType.INT8 ? WasmSignedType.SIGNED : WasmSignedType.UNSIGNED);
            } else {
                b.structGet(structure, field);
            }
        }

        private WasmFunction fill(WasmStructure structure) {
            WasmFunction function = fills.get(structure);
            if (function != null) {
                return function;
            }
            String name = structureNames.getOrDefault(structure, structure.getName());
            function = function("fill." + name, null, objectType);
            fills.put(structure, function);
            WasmInstructionBuilder b = body(function);
            if (structure.getSupertype() != null && structure != objectStruct) {
                WasmFunction parent = fill(structure.getSupertype());
                b.getLocal(parameter(function, 0)).call(parent);
            }
            List<WasmField> fields = structure.getFields();
            int from = structure == objectStruct ? fields.size() : ownFields(structure);
            if (from < fields.size()) {
                WasmLocal self = new WasmLocal(structure.getReference());
                function.add(self);
                b.getLocal(parameter(function, 0)).cast(structure.getReference()).setLocal(self);
                for (int i = from; i < fields.size(); i++) {
                    WasmField field = fields.get(i);
                    b.getLocal(self);
                    if (is(HOLDER, name)) {
                        b.call(helper("fillHeld" + sig(Object.class, void.class)));
                        continue;
                    }
                    if (field.getUnpackedType() == WasmType.EXTERN) {
                        fillForeign(b, self, name, i);
                    } else {
                        fillValue(b, field.getUnpackedType(), name + "." + field.getName());
                    }
                    b.structSet(structure, i);
                }
            }
            return function;
        }

        // Fields that hold a JS object. The two weak references are made again; an exception's JS side is only its
        // stack trace; anything else must be null when the copy is taken.

        private static final String WEAK_REFERENCE = "java.lang.ref.WeakReference";
        private static final String INTERNED = "org.teavm.backend.wasm.runtime.StringInternPool$Entry";
        private static final String THROWABLE = "java.lang.Throwable";

        private boolean is(String cls, String name) {
            return name.equals(ValueType.object(cls).toString());
        }

        private int foreignFields;

        private void saveForeign(WasmFunction function, WasmInstructionBuilder b, WasmLocal self, WasmStructure structure,
                int field, String where) {
            String name = structureNames.getOrDefault(structure, structure.getName());
            WasmFunction dataRef = helper("dataRef" + sig(Object.class, void.class));
            if (is(THROWABLE, name)) {
                return;
            }
            if (is(WEAK_REFERENCE, name) || is(INTERNED, name)) {
                WasmLocal target = new WasmLocal(objectType);
                function.add(target);
                b.nullConst(objectType).setLocal(target);
                WasmInstructionBuilder present = b.block();
                present.getLocal(self).structGet(structure, field).isNull().branch(present);
                present.getLocal(self).structGet(structure, field).call(is(INTERNED, name) ? stringDeref : deref)
                        .setLocal(target);
                b.getLocal(target).call(dataRef);
                if (is(WEAK_REFERENCE, name)) {
                    b.getLocal(self).structGet(structure, field).call(queueOf).call(dataRef);
                }
                return;
            }
            WasmInstructionBuilder absent = b.block();
            absent.getLocal(self).structGet(structure, field).isNull().branch(absent);
            absent.i32Const(++foreignFields).call(helper("foreign" + sig(int.class, void.class)));
            notes.add("foreign field\t" + foreignFields + "\t" + where);
        }

        private void fillForeign(WasmInstructionBuilder b, WasmLocal self, String name, int field) {
            WasmFunction dataRef = helper("dataRef" + sig(Object.class));
            if (is(WEAK_REFERENCE, name) || is(INTERNED, name)) {
                b.call(dataRef);
                // TeaVM's constructor for the reference; the JS side registers it with the collector again.
                if (is(INTERNED, name)) {
                    b.cast(((WasmType.Reference) createStringRef.getType().getParameterTypes().get(0)))
                            .getLocal(self).call(createStringRef);
                } else {
                    b.getLocal(self).call(dataRef)
                            .cast((WasmType.Reference) createWeakRef.getType().getParameterTypes().get(2))
                            .call(createWeakRef);
                }
                return;
            }
            b.nullConst(WasmType.EXTERN);
        }

        // What a parked thread's frame holds, see HeapImage.saveHeld.

        private static final String HOLDER = "org.teavm.runtime.Fiber$PlatformObjectWrapper";

        private void generateHolders() {
            WasmStructure holder = context.classInfoProvider().getClassInfo(HOLDER).getStructure();
            int held = WasmGCClassInfoProvider.CUSTOM_FIELD_OFFSETS;
            int data = WasmGCClassInfoProvider.ARRAY_DATA_FIELD_OFFSET;
            // One array class for each kind of data: Object[] stands for every array of references.
            Map<WasmArray, WasmGCClassInfo> arrays = new LinkedHashMap<>();
            for (WasmGCClassInfo info : classes()) {
                if (info.getValueType() instanceof ValueType.Array array && info.getStructure() != null
                        && info.getPointer() != null && (array.getItemType() instanceof ValueType.Primitive
                        || array.getItemType().equals(ValueType.object("java.lang.Object")))) {
                    arrays.put(dataType(info), info);
                }
            }

            WasmFunction kind = nativeMethod("heldKind");
            WasmLocal value = new WasmLocal(WasmType.ANY);
            kind.add(value);
            WasmInstructionBuilder b = body(kind);
            b.getLocal(parameter(kind, 0)).cast(holder.getReference()).structGet(holder, held).setLocal(value);
            answerWhen(b, 0, c -> c.getLocal(value).isNull());
            answerWhen(b, 1, c -> c.getLocal(value).test(objectStruct.getNonNullReference()));
            answerWhen(b, 2, c -> c.getLocal(value).test(classStruct.getNonNullReference()));
            for (WasmArray type : arrays.keySet()) {
                answerWhen(b, 3, c -> c.getLocal(value).test(type.getNonNullReference()));
            }
            answerWhen(b, 4, c -> c.getLocal(value).test(WasmType.SpecialReferenceKind.I31.asNonNullType()));
            answerWhen(b, 5, c -> c.getLocal(value).test(WasmType.SpecialReferenceKind.STRUCT.asNonNullType()));
            answerWhen(b, 6, c -> c.getLocal(value).test(WasmType.SpecialReferenceKind.ARRAY.asNonNullType()));
            b.i32Const(7);

            WasmFunction object = nativeMethod("heldObject");
            body(object).getLocal(parameter(object, 0)).cast(holder.getReference()).structGet(holder, held).cast(objectType);
            WasmFunction cls = nativeMethod("heldClass");
            body(cls).getLocal(parameter(cls, 0)).cast(holder.getReference()).structGet(holder, held)
                    .cast(classStruct.getReference());
            for (String name : List.of("holdObject", "holdClass")) {
                WasmFunction hold = nativeMethod(name);
                body(hold).getLocal(parameter(hold, 0)).cast(holder.getReference()).getLocal(parameter(hold, 1))
                        .structSet(holder, held);
            }

            WasmFunction holds = nativeMethod("holdsDataOf");
            WasmFunction hold = nativeMethod("holdDataOf");
            WasmFunction adopt = nativeMethod("adoptData");
            arrays.forEach((type, info) -> {
                WasmStructure array = info.getStructure();
                WasmInstructionBuilder other = body(holds).block();
                other.getLocal(parameter(holds, 1)).test(array.getNonNullReference()).negate().branch(other);
                other.getLocal(parameter(holds, 0)).cast(holder.getReference()).structGet(holder, held)
                        .test(type.getNonNullReference()).negate().branch(other);
                other.getLocal(parameter(holds, 0)).cast(holder.getReference()).structGet(holder, held)
                        .cast(type.getReference()).getLocal(parameter(holds, 1)).cast(array.getReference())
                        .structGet(array, data).refEqual().return_();

                other = body(hold).block();
                other.getLocal(parameter(hold, 1)).test(array.getNonNullReference()).negate().branch(other);
                other.getLocal(parameter(hold, 0)).cast(holder.getReference()).getLocal(parameter(hold, 1))
                        .cast(array.getReference()).structGet(array, data).structSet(holder, held).return_();

                other = body(adopt).block();
                other.getLocal(parameter(adopt, 1)).test(array.getNonNullReference()).negate().branch(other);
                other.getLocal(parameter(adopt, 0)).cast(holder.getReference()).structGet(holder, held)
                        .test(type.getNonNullReference()).negate().branch(other);
                other.getLocal(parameter(adopt, 1)).cast(array.getReference())
                        .getLocal(parameter(adopt, 0)).cast(holder.getReference()).structGet(holder, held)
                        .cast(type.getReference()).structSet(array, data)
                        .i32Const(1).return_();
            });
            body(holds).i32Const(0);
            body(adopt).i32Const(0);
        }

        private static WasmArray dataType(WasmGCClassInfo info) {
            return (WasmArray) ((WasmType.CompositeReference) info.getStructure().getFields()
                    .get(WasmGCClassInfoProvider.ARRAY_DATA_FIELD_OFFSET).getUnpackedType()).composite;
        }

        private static void answerWhen(WasmInstructionBuilder b, int answer, Consumer<WasmInstructionBuilder> condition) {
            WasmInstructionBuilder block = b.block();
            condition.accept(block);
            block.negate().branch(block);
            block.i32Const(answer).return_();
        }

        // Statics: every mutable global, and the objects immutable ones hold.

        private void generateStatics() {
            List<WasmGlobal> anchors = new ArrayList<>();
            List<WasmGlobal> statics = new ArrayList<>();
            Set<WasmGlobal> skipped = new LinkedHashSet<>(own);
            // The module's linear memory holds only byte arrays on their way to or from JS, so it and its bookkeeping
            // belong to the instance.
            for (String cls : List.of(IMAGE, "org.teavm.runtime.heap.Heap", "org.teavm.jso.impl.WasmBufferUtil")) {
                if (context.classes().get(cls) != null) {
                    classes().stream().filter(info -> is(cls, String.valueOf(info.getValueType())))
                            .forEach(info -> skipped.add(info.getInitializerPointer()));
                    for (var field : context.classes().get(cls).getFields()) {
                        if (field.hasModifier(ElementModifier.STATIC)) {
                            skipped.add(context.classInfoProvider().getStaticFieldLocation(field.getReference()));
                        }
                    }
                }
            }
            if (context.classes().get("java.nio.ByteBufferNative") != null) {
                problems.add("a direct ByteBuffer keeps its bytes in linear memory, which the copy leaves out");
            }
            Map<String, Integer> kinds = new TreeMap<>();
            for (WasmGlobal global : context.module().globals) {
                if (global.isImmutable()) {
                    if (global.getType() instanceof WasmType.CompositeReference reference
                            && reference.composite instanceof WasmStructure struct && isObject(struct)) {
                        anchors.add(global);
                    } else {
                        kinds.merge("immutable " + describe(global.getType()), 1, Integer::sum);
                    }
                } else if (!skipped.contains(global)) {
                    if (global.getType() == WasmType.EXTERN) {
                        // The host's own objects: whoever loads the copy has set these already.
                        notes.add("kept static\t" + global.getName());
                    } else if (isResource(global)) {
                        notes.add("constant table\t" + global.getName());
                    } else {
                        statics.add(global);
                        kinds.merge("mutable " + describe(global.getType()), 1, Integer::sum);
                    }
                }
            }
            kinds.forEach((kind, count) -> notes.add("statics\t" + count + "\t" + kind));
            notes.add("constants\t" + anchors.size());
            chunked(nativeMethod("listAnchors"), "listAnchors", anchors, helper("anchor" + sig(Object.class, void.class)));
            WasmFunction saveAll = nativeMethod("saveStatics");
            WasmFunction fillAll = nativeMethod("fillStatics");
            for (int from = 0; from < statics.size(); from += 1000) {
                WasmFunction save = function("saveStatics" + from, null);
                WasmFunction fill = function("fillStatics" + from, null);
                for (WasmGlobal global : statics.subList(from, Math.min(statics.size(), from + 1000))) {
                    saveValue(body(save).getGlobal(global), global.getType().asStorage(), "static " + global.getName());
                    WasmInstructionBuilder b = body(fill);
                    fillValue(b, global.getType(), "static " + global.getName());
                    b.setGlobal(global);
                }
                body(saveAll).call(save);
                body(fillAll).call(fill);
            }
        }

        /** TeaVM's build-time tables (locales, time zones): built with the module out of immutable parts and never set. */
        private static boolean isResource(WasmGlobal global) {
            if (!(global.getType() instanceof WasmType.CompositeReference reference)) {
                return false;
            }
            WasmInstruction made = global.getInitialValue().getLast();
            return reference.composite instanceof WasmArray array && array.isImmutable()
                    && made instanceof WasmArrayNewFixed
                    || reference.composite instanceof WasmStructure struct && isRecord(struct)
                    && made instanceof WasmStructNew;
        }

        /** A plain struct of TeaVM's that never changes, so an equal one can stand for it. */
        private static boolean isRecord(WasmStructure struct) {
            return struct.getName().endsWith("$$_nativeData") // an annotation's values
                    || !struct.getFields().isEmpty() && struct.getFields().stream().allMatch(WasmField::isImmutable);
        }

        private final Map<WasmStructure, WasmFunction> recordSaves = new LinkedHashMap<>();
        private final Map<WasmStructure, WasmFunction> recordFills = new LinkedHashMap<>();

        private WasmFunction saveRecord(WasmStructure struct, String where) {
            WasmFunction function = recordSaves.get(struct);
            if (function == null) {
                function = function("saveRecord." + struct.getName(), null, struct.getReference());
                recordSaves.put(struct, function);
                WasmFunction unsigned = helper("dataUnsigned" + sig(int.class, void.class));
                WasmLocal self = parameter(function, 0);
                WasmInstructionBuilder b = body(function);
                WasmInstructionBuilder present = b.block();
                present.getLocal(self).isNull().negate().branch(present);
                present.i32Const(0).call(unsigned).return_();
                b.i32Const(1).call(unsigned);
                for (int i = 0; i < struct.getFields().size(); i++) {
                    b.getLocal(self);
                    read(b, struct, i);
                    saveValue(b, struct.getFields().get(i).getType(), where + "." + struct.getFields().get(i).getName());
                }
            }
            return function;
        }

        private WasmFunction fillRecord(WasmStructure struct, String where) {
            WasmFunction function = recordFills.get(struct);
            if (function == null) {
                function = function("fillRecord." + struct.getName(), struct.getReference());
                recordFills.put(struct, function);
                WasmInstructionBuilder b = body(function);
                WasmInstructionBuilder present = b.block();
                present.call(helper("dataUnsigned" + sig(int.class))).branch(present);
                present.nullConst(struct.getReference()).return_();
                for (WasmField field : struct.getFields()) {
                    fillValue(b, field.getUnpackedType(), where + "." + field.getName());
                }
                b.structNew(struct);
            }
            return function;
        }

        private boolean isObject(WasmStructure structure) {
            return objectStruct == structure || objectStruct.isSupertypeOf(structure);
        }

        private static boolean isFunction(WasmType type) {
            return type == WasmType.FUNC || type instanceof WasmType.CompositeReference reference
                    && reference.composite instanceof WasmFunctionType;
        }

        private static String describe(WasmType type) {
            if (type instanceof WasmType.CompositeReference reference) {
                return reference.composite instanceof WasmFunctionType ? "function" : reference.composite.getName();
            }
            return type instanceof WasmType.SpecialReference special ? special.kind.toString()
                    : ((WasmType.Number) type).number.toString();
        }

        // One value on the stack.

        private void saveValue(WasmInstructionBuilder b, WasmStorageType stored, String where) {
            if (stored instanceof WasmStorageType.Packed) {
                b.call(helper("dataInt" + sig(int.class, void.class)));
                return;
            }
            WasmType type = stored.asUnpackedType();
            if (type instanceof WasmType.Number number) {
                b.call(switch (number.number) {
                    case INT32 -> helper("dataInt" + sig(int.class, void.class));
                    case INT64 -> helper("dataLong" + sig(long.class, void.class));
                    case FLOAT32 -> helper("dataFloat" + sig(float.class, void.class));
                    case FLOAT64 -> helper("dataDouble" + sig(double.class, void.class));
                });
                return;
            }
            if (type instanceof WasmType.CompositeReference reference) {
                if (reference.composite instanceof WasmStructure struct && isObject(struct)) {
                    b.call(helper("dataRef" + sig(Object.class, void.class)));
                    return;
                }
                if (reference.composite == classStruct) {
                    b.call(helper("dataClass" + sig(ClassInfo.class, void.class)));
                    return;
                }
                if (reference.composite == context.classInfoProvider().reflectionTypes().methodInfo().structure()) {
                    b.call(helper("dataMethod" + sig(MethodInfo.class, void.class)));
                    return;
                }
                if (reference.composite == context.classInfoProvider().reflectionTypes().fieldInfo().structure()) {
                    b.call(helper("dataField" + sig(FieldInfo.class, void.class)));
                    return;
                }
                if (reference.composite instanceof WasmStructure struct && isRecord(struct)) {
                    b.call(saveRecord(struct, where));
                    return;
                }
            }
            if (isFunction(type)) {
                b.call(functionNumber).call(helper("dataInt" + sig(int.class, void.class)));
                return;
            }
            problems.add(where + " is " + describe(type));
            b.drop();
        }

        private void fillValue(WasmInstructionBuilder b, WasmType type, String where) {
            if (type instanceof WasmType.Number number) {
                b.call(switch (number.number) {
                    case INT32 -> helper("dataInt" + sig(int.class));
                    case INT64 -> helper("dataLong" + sig(long.class));
                    case FLOAT32 -> helper("dataFloat" + sig(float.class));
                    case FLOAT64 -> helper("dataDouble" + sig(double.class));
                });
                return;
            }
            if (type instanceof WasmType.CompositeReference reference) {
                if (reference.composite instanceof WasmStructure struct && isObject(struct)) {
                    b.call(helper("dataRef" + sig(Object.class)));
                    if (struct != objectStruct) {
                        b.cast(reference);
                    }
                    return;
                }
                if (reference.composite == classStruct) {
                    b.call(helper("dataClass" + sig(ClassInfo.class)));
                    return;
                }
                if (reference.composite == context.classInfoProvider().reflectionTypes().methodInfo().structure()) {
                    b.call(helper("dataMethod" + sig(MethodInfo.class)));
                    return;
                }
                if (reference.composite == context.classInfoProvider().reflectionTypes().fieldInfo().structure()) {
                    b.call(helper("dataField" + sig(FieldInfo.class)));
                    return;
                }
                if (reference.composite instanceof WasmStructure struct && isRecord(struct)) {
                    b.call(fillRecord(struct, where));
                    return;
                }
            }
            if (isFunction(type)) {
                b.call(helper("dataInt" + sig(int.class))).call(functionAt);
                if (type != WasmType.FUNC) {
                    b.cast((WasmType.Reference) type);
                }
                return;
            }
            b.nullConst((WasmType.Reference) type);
        }

        private static String sig(Class<?>... types) {
            return new MethodReference(IMAGE, "x", Arrays.stream(types).map(ValueType::parse).toArray(ValueType[]::new))
                    .signatureToString();
        }
    }
}
