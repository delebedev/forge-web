package forge.web.wasm.shim;
import org.objectweb.asm.*;
import org.teavm.extension.spi.transformation.*;
import java.util.*;
public class ShimTransformer implements ResourceTransformer {
    static final Map<String, String[]> MAP = new HashMap<>();
    static {
        // owner.name+desc -> {staticName, staticDesc}
        MAP.put("java/lang/Runtime.maxMemory()J", new String[]{"maxMemory", "(Ljava/lang/Runtime;)J"});
        MAP.put("java/io/File.toPath()Ljava/nio/file/Path;", new String[]{"toPath", "(Ljava/io/File;)Ljava/nio/file/Path;"});
        MAP.put("java/util/Collections.emptyNavigableMap()Ljava/util/NavigableMap;", new String[]{"emptyNavigableMap", "()Ljava/util/NavigableMap;"});
        MAP.put("java/util/Collections.rotate(Ljava/util/List;I)V", new String[]{"rotate", "(Ljava/util/List;I)V"});
        MAP.put("java/lang/Package.getImplementationVersion()Ljava/lang/String;", new String[]{"getImplementationVersion", "(Ljava/lang/Package;)Ljava/lang/String;"});
        MAP.put("java/lang/Class.isAnonymousClass()Z", new String[]{"isAnonymousClass", "(Ljava/lang/Class;)Z"});
        MAP.put("java/lang/Thread.join(J)V", new String[]{"join", "(Ljava/lang/Thread;J)V"});
        MAP.put("java/lang/Thread.stop()V", new String[]{"stop", "(Ljava/lang/Thread;)V"});
        MAP.put("java/lang/reflect/Method.invoke(Ljava/lang/Object;[Ljava/lang/Object;)Ljava/lang/Object;", new String[]{"invoke", "(Ljava/lang/reflect/Method;Ljava/lang/Object;[Ljava/lang/Object;)Ljava/lang/Object;"});
        MAP.put("java/lang/Thread.yield()V", new String[]{"yieldToEventLoop", "()V"});
        MAP.put("forge/util/AITimeoutTracker.check()V", new String[]{"aiCheck", "()V"});
        MAP.put("java/lang/Thread.getName()Ljava/lang/String;", new String[]{"threadName", "(Ljava/lang/Thread;)Ljava/lang/String;"});
        MAP.put("java/lang/System.getenv()Ljava/util/Map;", new String[]{"getenv", "()Ljava/util/Map;"});
        MAP.put("java/nio/file/Files.readString(Ljava/nio/file/Path;)Ljava/lang/String;", new String[]{"readString", "(Ljava/nio/file/Path;)Ljava/lang/String;"});
        MAP.put("java/util/Spliterators.emptySpliterator()Ljava/util/Spliterator;", new String[]{"emptySpliterator", "()Ljava/util/Spliterator;"});
        MAP.put("java/lang/Character$UnicodeBlock.of(C)Ljava/lang/Character$UnicodeBlock;", new String[]{"unicodeBlockOf", "(C)Ljava/lang/Object;"});
        MAP.put("java/lang/Character$UnicodeBlock.of(I)Ljava/lang/Character$UnicodeBlock;", new String[]{"unicodeBlockOfCp", "(I)Ljava/lang/Object;"});
    }
    /**
     * Engine methods that start with a call to Shim.busy (every overload): a long synchronous step, such as one
     * resolution creating 150 tokens or a mana check over a large board, keeps calling one of them. The transformer
     * fails on a probed class that lacks the method; the compiler driver fails when a probed class is not compiled.
     */
    public static final Set<String> BUSY_PROBES = Set.of(
        "forge/game/GameAction.changeZone",
        "forge/game/GameAction.checkStaticAbilities",
        "forge/game/replacement/ReplacementHandler.getReplacementList");
    public static int hits;
    static final String TC = "org/teavm/classlib/java/util/TComparator";
    /** Replaces TeaVM's merge sort for Object[] with the JDK's TimSort so ties/inconsistent comparators order identically. */
    static byte[] patchArraysSort(byte[] res) {
        org.objectweb.asm.tree.ClassNode cn = new org.objectweb.asm.tree.ClassNode();
        new ClassReader(res).accept(cn, 0);
        Map<String, String> targets = Map.of(
            "([Ljava/lang/Object;)V", "([Ljava/lang/Object;)V",
            "([Ljava/lang/Object;II)V", "([Ljava/lang/Object;II)V",
            "([Ljava/lang/Object;IIL" + TC + ";)V", "([Ljava/lang/Object;IIL" + TC + ";)V",
            "([Ljava/lang/Object;L" + TC + ";)V", "([Ljava/lang/Object;L" + TC + ";)V");
        for (org.objectweb.asm.tree.MethodNode m : cn.methods) {
            if (!m.name.equals("sort") || !targets.containsKey(m.desc)) continue;
            org.objectweb.asm.tree.InsnList il = new org.objectweb.asm.tree.InsnList();
            Type[] args = Type.getArgumentTypes(m.desc);
            for (int i = 0, slot = 0; i < args.length; slot += args[i].getSize(), i++)
                il.add(new org.objectweb.asm.tree.VarInsnNode(args[i].getOpcode(Opcodes.ILOAD), slot));
            il.add(new org.objectweb.asm.tree.MethodInsnNode(Opcodes.INVOKESTATIC, "forge/web/wasm/shim/openjdk/JdkSort", "sort", m.desc.replace(TC, "java/util/Comparator"), false));
            il.add(new org.objectweb.asm.tree.InsnNode(Opcodes.RETURN));
            m.instructions = il; m.tryCatchBlocks.clear(); m.localVariables = null;
            hits++;
        }
        ClassWriter w = new ClassWriter(ClassWriter.COMPUTE_MAXS);
        cn.accept(w);
        return w.toByteArray();
    }
    /** System.nanoTime goes on from a loaded {@link HeapImage}'s time; the host's own clock starts again in each worker. */
    static byte[] patchNanoTime(byte[] res) {
        ClassReader reader = new ClassReader(res);
        ClassWriter w = new ClassWriter(reader, ClassWriter.COMPUTE_MAXS);
        int before = hits;
        reader.accept(new ClassVisitor(Opcodes.ASM9, w) {
            @Override public MethodVisitor visitMethod(int a, String n, String d, String s, String[] e) {
                return new MethodVisitor(Opcodes.ASM9, super.visitMethod(a, n, d, s, e)) {
                    @Override public void visitMethodInsn(int op, String owner, String mn, String md, boolean itf) {
                        super.visitMethodInsn(op, owner, mn, md, itf);
                        if (owner.equals("org/teavm/jso/browser/Performance") && mn.equals("now")) {
                            hits++;
                            super.visitMethodInsn(Opcodes.INVOKESTATIC, "forge/web/wasm/shim/HeapImage", "time", "(D)D", false);
                        }
                    }
                };
            }
        }, 0);
        if (hits == before) throw new IllegalStateException("System.nanoTime no longer reads Performance.now");
        return w.toByteArray();
    }
    /** Adds JDK-compatible nextInt(int) to TRandom (TeaVM inherits a different algorithm from RandomGenerator). */
    static byte[] patchRandom(byte[] res) {
        try (java.io.InputStream in = ShimTransformer.class.getResourceAsStream("/forge/web/wasm/shim/RandomTemplate.class")) {
            org.objectweb.asm.tree.ClassNode tpl = new org.objectweb.asm.tree.ClassNode();
            new ClassReader(in.readAllBytes()).accept(tpl, 0);
            org.objectweb.asm.tree.ClassNode cn = new org.objectweb.asm.tree.ClassNode();
            new ClassReader(res).accept(cn, 0);
            for (org.objectweb.asm.tree.MethodNode m : tpl.methods) {
                if (!m.name.equals("nextInt") || !m.desc.equals("(I)I")) continue;
                for (org.objectweb.asm.tree.AbstractInsnNode i = m.instructions.getFirst(); i != null; i = i.getNext())
                    if (i instanceof org.objectweb.asm.tree.MethodInsnNode mi && (mi.owner.equals("forge/web/wasm/shim/RandomTemplate") || mi.owner.equals("java/util/Random")))
                        mi.owner = "org/teavm/classlib/java/util/TRandom";
                m.localVariables = null;
                cn.methods.add(m);
            }
            ClassWriter w = new ClassWriter(ClassWriter.COMPUTE_MAXS);
            cn.accept(w);
            return w.toByteArray();
        } catch (java.io.IOException e) { throw new RuntimeException(e); }
    }
    /**
     * Compiled class-library replacements (this source set's own `org/teavm/classlib` classes). The build passes
     * their directory, because the stock class library comes first on the compiler's class path.
     */
    private static final java.nio.file.Path REPLACEMENTS = java.nio.file.Path.of(
            Objects.requireNonNull(System.getProperty("forge.wasm.shimClasses"), "forge.wasm.shimClasses"));

    @Override public byte[] transform(ResourceTransformerEnvironment env, String name, byte[] res) {
        byte[] out = shim(name, res);
        return name.endsWith(".class") ? nullLiteralCompares(out) : out;
    }

    /**
     * TeaVM's nullness analysis (ADVANCED and FULL) pairs the operands of every reference comparison, and once one
     * operand is the null literal it marks the other non-null in the whole method, not only where the comparison
     * failed. Constant-condition elimination then removes that variable's {@code x == null} checks in other
     * branches: Forge's {@code null == combat} next to {@code combat == null} let a null Combat reach
     * {@code isBlocking}. javac compiles {@code null == x} (literal first) to {@code aconst_null; <x>; if_acmp*}, with
     * any expression for {@code x}. The frames tell where an operand is the null constant (ASM's
     * {@link org.objectweb.asm.commons.AnalyzerAdapter} tracks it as {@link Opcodes#NULL}); every such comparison
     * drops the null ({@code pop}, or {@code swap; pop} when it is the first operand) and becomes
     * {@code ifnull}/{@code ifnonnull}, which the analysis reads per branch. Same values, same branch.
     */
    static byte[] nullLiteralCompares(byte[] res) {
        ClassReader reader = new ClassReader(res);
        ClassWriter w = new ClassWriter(0);
        boolean[] changed = {false};
        try {
            reader.accept(new ClassVisitor(Opcodes.ASM9, w) {
                String owner;

                @Override public void visit(int version, int access, String name, String sig, String sup, String[] itf) {
                    owner = name;
                    super.visit(version, access, name, sig, sup, itf);
                }

                @Override public MethodVisitor visitMethod(int access, String name, String desc, String sig, String[] ex) {
                    MethodVisitor out = super.visitMethod(access, name, desc, sig, ex);
                    org.objectweb.asm.commons.AnalyzerAdapter[] frames = {null};
                    frames[0] = new org.objectweb.asm.commons.AnalyzerAdapter(owner, access, name, desc,
                            new MethodVisitor(Opcodes.ASM9, out) {
                        @Override public void visitJumpInsn(int op, Label label) {
                            // The adapter hands an instruction on before it applies it: this is the stack before the jump.
                            List<Object> stack = frames[0].stack;
                            if ((op == Opcodes.IF_ACMPEQ || op == Opcodes.IF_ACMPNE) && stack != null && stack.size() >= 2) {
                                boolean second = stack.get(stack.size() - 1) == Opcodes.NULL;
                                if (second || stack.get(stack.size() - 2) == Opcodes.NULL) {
                                    if (!second) super.visitInsn(Opcodes.SWAP);
                                    super.visitInsn(Opcodes.POP);
                                    super.visitJumpInsn(op == Opcodes.IF_ACMPEQ ? Opcodes.IFNULL : Opcodes.IFNONNULL, label);
                                    changed[0] = true;
                                    hits++;
                                    return;
                                }
                            }
                            super.visitJumpInsn(op, label);
                        }
                    });
                    return frames[0];
                }
            }, ClassReader.EXPAND_FRAMES);
        } catch (IllegalArgumentException e) {
            return res; // JSR/RET (pre-Java 6 class files), which the adapter does not follow and javac no longer emits
        }
        return changed[0] ? w.toByteArray() : res;
    }

    private static byte[] shim(String name, byte[] res) {
        if (name.startsWith("org/teavm/classlib/")) {
            java.nio.file.Path replacement = REPLACEMENTS.resolve(name);
            if (java.nio.file.Files.exists(replacement)) {
                try { hits++; return java.nio.file.Files.readAllBytes(replacement); } catch (java.io.IOException e) { throw new java.io.UncheckedIOException(e); }
            }
        }
        if (name.equals("org/teavm/classlib/java/util/TRandom.class")) return patchRandom(res);
        if (name.equals("org/teavm/classlib/java/lang/TSystem.class")) return patchNanoTime(res);
        if (name.equals("forge/game/keyword/KeywordInstance.class")) {
            // TeaVM 0.17.1 fills KeywordInstance's vtable slot with the interface's abstract getTitle and fails to emit it.
            org.objectweb.asm.tree.ClassNode cn = new org.objectweb.asm.tree.ClassNode();
            new ClassReader(res).accept(cn, 0);
            MethodVisitor mv = cn.visitMethod(Opcodes.ACC_PUBLIC, "getTitle", "()Ljava/lang/String;", null, null);
            mv.visitCode();
            mv.visitTypeInsn(Opcodes.NEW, "java/lang/AbstractMethodError"); mv.visitInsn(Opcodes.DUP);
            mv.visitMethodInsn(Opcodes.INVOKESPECIAL, "java/lang/AbstractMethodError", "<init>", "()V", false);
            mv.visitInsn(Opcodes.ATHROW); mv.visitMaxs(2, 1); mv.visitEnd();
            hits++;
            ClassWriter cw = new ClassWriter(0); cn.accept(cw); return cw.toByteArray();
        }
        if (name.equals("forge/game/keyword/KeywordWithCost.class")) {
            // Pairs with the KeywordInstance stub: the title of cost keywords comes from KeywordWithCostInterface's
            // default method, which a superclass method would otherwise shadow.
            org.objectweb.asm.tree.ClassNode cn = new org.objectweb.asm.tree.ClassNode();
            new ClassReader(res).accept(cn, 0);
            MethodVisitor mv = cn.visitMethod(Opcodes.ACC_PUBLIC, "getTitle", "()Ljava/lang/String;", null, null);
            mv.visitCode();
            mv.visitVarInsn(Opcodes.ALOAD, 0);
            mv.visitMethodInsn(Opcodes.INVOKESPECIAL, "forge/game/keyword/KeywordWithCostInterface", "getTitle", "()Ljava/lang/String;", true);
            mv.visitInsn(Opcodes.ARETURN); mv.visitMaxs(1, 1); mv.visitEnd();
            hits++;
            ClassWriter cw = new ClassWriter(0); cn.accept(cw); return cw.toByteArray();
        }
        if (name.equals("org/teavm/runtime/Fiber.class")) {
            ClassReader fr = new ClassReader(res); ClassWriter fw = new ClassWriter(0);
            fr.accept(new ClassVisitor(Opcodes.ASM9, fw) {
                @Override public MethodVisitor visitMethod(int a, String n, String d, String s, String[] e) {
                    return new MethodVisitor(Opcodes.ASM9, super.visitMethod(a, n, d, s, e)) {
                        @Override public void visitMethodInsn(int op, String owner, String mn, String md, boolean itf) {
                            if (owner.equals("java/util/Arrays") && mn.equals("copyOf")) { hits++; owner = "forge/web/wasm/shim/FiberGrow"; }
                            super.visitMethodInsn(op, owner, mn, md, itf);
                        }
                    };
                }
            }, 0);
            return fw.toByteArray();
        }
        if (name.equals("org/teavm/classlib/java/util/TArrays.class")) return patchArraysSort(res);
        if (name.startsWith("org/teavm/classlib/java/util/regex/TMatcher")) {
            // A replacement's `$n` for a group that took no part in the match: the JDK appends nothing, TeaVM throws
            // IllegalArgumentException (first use) or appends "null" (the cached parts, TMatcher$1). Forge's X-amount
            // keyword reminders replace with "%$1s" over an optional group, so a game with Annihilator X could not start.
            String matcher = "org/teavm/classlib/java/util/regex/TMatcher";
            ClassReader mr = new ClassReader(res); ClassWriter mw = new ClassWriter(0);
            mr.accept(new ClassVisitor(Opcodes.ASM9, mw) {
                @Override public MethodVisitor visitMethod(int a, String n, String d, String s, String[] e) {
                    MethodVisitor mv = super.visitMethod(a, n, d, s, e);
                    if (!n.equals("processReplacement") && !(n.equals("toString") && !name.equals(matcher + ".class"))) return mv;
                    return new MethodVisitor(Opcodes.ASM9, mv) {
                        @Override public void visitMethodInsn(int op, String owner, String mn, String md, boolean itf) {
                            if (owner.equals(matcher) && mn.equals("group") && md.equals("(I)Ljava/lang/String;")) {
                                hits++;
                                super.visitMethodInsn(Opcodes.INVOKESTATIC, "forge/web/wasm/shim/Shim", "replacementGroup", "(Ljava/util/regex/Matcher;I)Ljava/lang/String;", false);
                                return;
                            }
                            super.visitMethodInsn(op, owner, mn, md, itf);
                        }
                    };
                }
            }, 0);
            return mw.toByteArray();
        }
        if (name.equals("org/teavm/classlib/java/util/zip/TZipFile.class")) {
            // A raw inflater reports the end of a deflated entry only after one more input byte, which the JDK
            // supplies as a dummy byte. TeaVM limits the entry stream to the compressed size, so every deflated
            // entry ends in EOFException; let the stream read one byte past it (the next header).
            ClassReader zr = new ClassReader(res); ClassWriter zw = new ClassWriter(0);
            zr.accept(new ClassVisitor(Opcodes.ASM9, zw) {
                @Override public MethodVisitor visitMethod(int a, String n, String d, String s, String[] e) {
                    MethodVisitor mv = super.visitMethod(a, n, d, s, e);
                    if (!n.equals("getInputStream")) return mv;
                    return new MethodVisitor(Opcodes.ASM9, mv) {
                        @Override public void visitFieldInsn(int op, String owner, String fn, String fd) {
                            if (op == Opcodes.PUTFIELD && owner.endsWith("TZipFile$RAFStream") && fn.equals("mLength")) {
                                hits++; super.visitInsn(Opcodes.LCONST_1); super.visitInsn(Opcodes.LADD);
                            }
                            super.visitFieldInsn(op, owner, fn, fd);
                        }
                        @Override public void visitMaxs(int stack, int locals) { super.visitMaxs(stack + 2, locals); }
                    };
                }
            }, 0);
            return zw.toByteArray();
        }
        if (!name.endsWith(".class") || name.startsWith("org/teavm/") || name.startsWith("java/") || name.startsWith("forge/web/wasm/shim/")) return res;
        ClassReader r = new ClassReader(res);
        ClassWriter w = new ClassWriter(0);
        boolean[] changed = {false};
        // ConcurrentHashMap.KeySetView is absent in TeaVM: retype it as java.util.Set everywhere (fields, casts, calls).
        boolean ksv = new String(res, java.nio.charset.StandardCharsets.ISO_8859_1).contains("ConcurrentHashMap$KeySetView");
        if (ksv) changed[0] = true;
        String className = name.substring(0, name.length() - ".class".length());
        Set<String> probed = new HashSet<>();
        ClassVisitor inner = new ClassVisitor(Opcodes.ASM9, w) {
            @Override public MethodVisitor visitMethod(int a, String n, String d, String s, String[] e) {
                boolean probe = BUSY_PROBES.contains(className + "." + n);
                return new MethodVisitor(Opcodes.ASM9, super.visitMethod(a, n, d, s, e)) {
                    @Override public void visitCode() {
                        super.visitCode();
                        if (probe) { changed[0] = true; hits++; probed.add(className + "." + n); super.visitMethodInsn(Opcodes.INVOKESTATIC, "forge/web/wasm/shim/Shim", "busy", "()V", false); }
                    }
                    @Override public void visitMethodInsn(int op, String owner, String mn, String md, boolean itf) {
                        if (owner.equals("java/util/concurrent/ConcurrentHashMap") && mn.equals("newKeySet")) { changed[0] = true; hits++; super.visitMethodInsn(Opcodes.INVOKESTATIC, "forge/web/wasm/shim/Shim", "newKeySet", "()Ljava/util/Set;", false); return; }
                        if (ksv && owner.equals("java/util/Set") && op == Opcodes.INVOKEVIRTUAL) { op = Opcodes.INVOKEINTERFACE; itf = true; }
                        if (owner.equals("java/lang/Character$UnicodeBlock") && mn.equals("equals")) { changed[0] = true; hits++; super.visitMethodInsn(op, "java/lang/Object", mn, md, itf); return; }
                        String[] t = MAP.get(owner + "." + mn + md);
                        if (t != null) { changed[0] = true; hits++; super.visitMethodInsn(Opcodes.INVOKESTATIC, "forge/web/wasm/shim/Shim", t[0], t[1], false); return; }
                        super.visitMethodInsn(op, owner, mn, md, itf);
                    }
                    @Override public void visitFieldInsn(int op, String owner, String fn, String fd) {
                        if (op == Opcodes.GETSTATIC && owner.equals("java/lang/Character$UnicodeBlock")) { changed[0] = true; hits++; super.visitInsn(Opcodes.ACONST_NULL); return; }
                        super.visitFieldInsn(op, owner, fn, fd);
                    }
                    @Override public void visitTypeInsn(int op, String t) {
                        if (t.equals("java/lang/Character$UnicodeBlock")) { changed[0] = true; t = "java/lang/Object"; }
                        super.visitTypeInsn(op, t);
                    }
                };
            }
        };
        r.accept(ksv ? new org.objectweb.asm.commons.ClassRemapper(inner, new org.objectweb.asm.commons.SimpleRemapper("java/util/concurrent/ConcurrentHashMap$KeySetView", "java/util/Set")) : inner, 0);
        // A Forge rename at a pin bump would drop a probe silently and bring back the deadline failures: fail the build.
        for (String p : BUSY_PROBES)
            if (p.startsWith(className + ".") && !probed.contains(p)) throw new IllegalStateException("busy probe " + p + " matches no method");
        return changed[0] ? w.toByteArray() : res;
    }
}
