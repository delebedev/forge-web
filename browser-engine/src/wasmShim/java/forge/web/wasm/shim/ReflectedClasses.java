package forge.web.wasm.shim;

import java.lang.reflect.Constructor;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.teavm.backend.wasm.TeaVMWasmGCHost;
import org.teavm.dependency.AbstractDependencyListener;
import org.teavm.dependency.DependencyAgent;
import org.teavm.dependency.MethodDependency;
import org.teavm.dependency.MethodDependencyInfo;
import org.teavm.model.AccessLevel;
import org.teavm.model.ClassReader;
import org.teavm.model.ElementModifier;
import org.teavm.model.MethodDescriptor;
import org.teavm.model.MethodReader;
import org.teavm.model.MethodReference;
import org.teavm.model.ValueType;
import org.teavm.model.VariableReader;
import org.teavm.model.instructions.AbstractInstructionReader;
import org.teavm.reflection.ReflectionDependencyListener;
import org.teavm.vm.spi.TeaVMHost;
import org.teavm.vm.spi.TeaVMPlugin;

/**
 * Keeps, and checks, every class Forge creates by reflection from a table, and every Guava EventBus subscriber.
 * The build fails, naming the class, when one is missing from the module or its constructor or subscriber method
 * cannot be reached by reflection there.
 * <p>
 * Forge maps names to classes in five tables ({@link #TABLES}): each is an enum or class whose class literals name
 * the classes, all of one base class, that Forge builds with one constructor. The classes are read from the
 * table's own bytecode, so a class Forge adds is covered without editing anything here. TeaVM keeps a constructor
 * for reflection only for the classes whose {@code Class} values its flow analysis sees reach the receiver of
 * {@code Class.getDeclaredConstructors} ({@code getConstructor} goes through it), and whether it sees that flow
 * from a table depends on the order it meets calls elsewhere: one added Leyline call once cut the module's AI
 * policies from 409 to 192 and the AI failed with "No default constructor". So this plugin puts every table's
 * classes on that receiver directly. {@link ForgeReflection} still decides which constructors are reflectable.
 * <p>
 * Guava's EventBus finds {@code @Subscribe} methods with {@code getDeclaredMethods}; a subscriber whose methods are
 * not reflectable silently receives nothing. Every class TeaVM sees passed to {@code EventBus.register} is checked.
 * <p>
 * The check reads TeaVM's own record of what it made reflectable ({@code ReflectionDependencyListener}), so it
 * sees what the module will answer at run time, including a class {@link ForgeReflection} leaves out.
 */
public class ReflectedClasses extends AbstractDependencyListener implements TeaVMPlugin {
    /** A Forge table: its class literals that extend {@code base} are built with {@code constructor}. */
    record Table(String kind, String table, String base, String constructor, boolean publicOnly, String failure) {}

    static final List<Table> TABLES = List.of(
            new Table("effect", "forge.game.ability.ApiType", "forge.game.ability.SpellAbilityEffect", "()V", true,
                    "ApiType.getSpellEffect throws \"No default constructor\" for every ability of that API"),
            new Table("AI policy", "forge.ai.SpellApiToAi", "forge.ai.SpellAbilityAi", "()V", true,
                    "the browser AI fails with \"No default constructor\""),
            new Table("trigger", "forge.game.trigger.TriggerType", "forge.game.trigger.Trigger",
                    "(Ljava/util/Map;Lforge/game/card/Card;Z)V", false,
                    "TriggerType cannot initialise and no card with a trigger loads"),
            new Table("replacement", "forge.game.replacement.ReplacementType",
                    "forge.game.replacement.ReplacementEffect", "(Ljava/util/Map;Lforge/game/card/Card;Z)V", false,
                    "ReplacementType.createReplacement throws \"No constructor found\" for that replacement"),
            new Table("keyword", "forge.game.keyword.Keyword", "forge.game.keyword.KeywordInstance", "()V", true,
                    "Keyword.getInstance silently falls back to SimpleKeyword and the keyword loses its abilities"));
    static final String SUBSCRIBE = "com.google.common.eventbus.Subscribe";
    private static final MethodReference GET_DECLARED_CONSTRUCTORS =
            new MethodReference(Class.class, "getDeclaredConstructors", Constructor[].class);

    private static final MethodReference REGISTER =
            new MethodReference("com.google.common.eventbus.EventBus", "register", ValueType.object("java.lang.Object"),
                    ValueType.VOID);

    private TeaVMHost host;
    private Map<Table, Set<String>> classes;
    private long nanos;

    @Override
    public void install(TeaVMHost host) {
        this.host = host;
        host.add(this);
    }

    /** Each table's concrete classes that extend its base, from the table's class literals. */
    private Map<Table, Set<String>> classes(DependencyAgent agent) {
        if (classes == null) {
            classes = new LinkedHashMap<>();
            for (Table t : TABLES) {
                Set<String> found = new LinkedHashSet<>();
                ClassReader table = agent.getClassSource().get(t.table());
                if (table != null) {
                    var literals = new AbstractInstructionReader() {
                        @Override
                        public void classConstant(VariableReader receiver, ValueType cst) {
                            if (cst instanceof ValueType.Object object) {
                                String name = object.getClassName();
                                ClassReader cls = agent.getClassSource().get(name);
                                if (cls != null && !cls.hasModifier(ElementModifier.ABSTRACT)
                                        && agent.getClassHierarchy().isSuperType(t.base(), name, false)) {
                                    found.add(name);
                                }
                            }
                        }
                    };
                    for (MethodReader method : table.getMethods()) {
                        if (method.getProgram() != null) {
                            for (int i = 0; i < method.getProgram().basicBlockCount(); i++) {
                                method.getProgram().basicBlockAt(i).readAllInstructions(literals);
                            }
                        }
                    }
                }
                classes.put(t, found);
            }
        }
        return classes;
    }

    @Override
    public void methodReached(DependencyAgent agent, MethodDependency method) {
        if (method.getReference().equals(GET_DECLARED_CONSTRUCTORS)) {
            long started = System.nanoTime();
            for (Set<String> found : classes(agent).values()) {
                for (String cls : found) {
                    agent.linkClass(cls);
                    method.getVariable(0).getClassValueNode().propagate(agent.getType(ValueType.object(cls)));
                }
            }
            nanos += System.nanoTime() - started;
        }
    }

    /** TeaVM's reflection bookkeeping for this build; it lives in the Wasm target, which exposes it to no plugin. */
    private ReflectionDependencyListener reflection() {
        Object target = host.getExtension(TeaVMWasmGCHost.class);
        try {
            var field = target.getClass().getDeclaredField("reflection");
            field.setAccessible(true);
            return (ReflectionDependencyListener) field.get(target);
        } catch (ReflectiveOperationException | RuntimeException e) {
            throw new IllegalStateException("Reflection check: cannot read TeaVM's reflection record from "
                    + target + "; TeaVM changed, update " + ReflectedClasses.class.getName(), e);
        }
    }

    /** Whether the module answers {@code method} of {@code cls} by reflection. */
    private static boolean reflectable(DependencyAgent agent, ReflectionDependencyListener reflection, String cls,
            MethodDescriptor method) {
        MethodDependencyInfo dependency = agent.getMethod(new MethodReference(cls, method));
        return reflection.getClassesWithReflectableMethods().contains(cls)
                && reflection.getAccessibleMethods(cls).contains(method)
                && dependency != null && dependency.isUsed();
    }

    @Override
    public void completing(DependencyAgent agent) {
        long started = System.nanoTime();
        ReflectionDependencyListener reflection = reflection();
        List<String> counts = new ArrayList<>();
        for (var entry : classes(agent).entrySet()) {
            Table t = entry.getKey();
            if (entry.getValue().isEmpty()) {
                agent.getDiagnostics().error(null, "Reflection check: found no " + t.base() + " class literal in "
                        + t.table() + ". The table moved or changed shape; update " + ReflectedClasses.class.getName()
                        + " (browser-engine/src/wasmShim).");
                continue;
            }
            MethodDescriptor constructor = MethodDescriptor.parse("<init>" + t.constructor());
            int kept = 0;
            for (String cls : entry.getValue()) {
                MethodReader declared = agent.getClassSource().get(cls).getMethod(constructor);
                boolean visible = declared != null && (!t.publicOnly() || declared.getLevel() == AccessLevel.PUBLIC);
                if (visible && reflectable(agent, reflection, cls, constructor)) {
                    kept++;
                } else {
                    agent.getDiagnostics().error(null, "Reflection check: " + t.kind() + " " + cls + ", which "
                            + t.table() + " maps, has no " + (t.publicOnly() ? "public " : "") + "constructor "
                            + t.constructor() + " reachable by reflection in the module, so " + t.failure()
                            + ". Keep the class reflectable in ForgeReflection (browser-engine/src/wasmShim)"
                            + (declared == null ? ", or give it that constructor." : "."));
                }
            }
            counts.add(t.kind() + " " + kept + "/" + entry.getValue().size());
        }
        // The objects TeaVM sees passed to EventBus.register; Guava reads the @Subscribe methods of each one's class
        // and superclasses.
        int subscribers = 0;
        int subscribed = 0;
        MethodDependencyInfo register = agent.getMethod(REGISTER);
        if (register != null && register.isUsed()) {
            Set<String> seen = new LinkedHashSet<>();
            Set<String> subscriberClasses = new LinkedHashSet<>();
            for (ValueType type : register.getVariable(1).getTypes()) {
                if (!(type instanceof ValueType.Object object)) {
                    continue;
                }
                boolean any = false;
                for (ClassReader cls = agent.getClassSource().get(object.getClassName()); cls != null;
                        cls = cls.getParent() == null ? null : agent.getClassSource().get(cls.getParent())) {
                    if (!seen.add(cls.getName())) {
                        any |= subscriberClasses.contains(cls.getName());
                        continue;
                    }
                    for (MethodReader method : cls.getMethods()) {
                        if (method.getAnnotations().get(SUBSCRIBE) == null) {
                            continue;
                        }
                        any = true;
                        subscriberClasses.add(cls.getName());
                        if (reflectable(agent, reflection, cls.getName(), method.getDescriptor())) {
                            subscribed++;
                        } else {
                            agent.getDiagnostics().error(null, "Reflection check: EventBus subscriber method "
                                    + method.getReference() + " is not reachable by reflection in the module, so it"
                                    + " would silently receive no events. Keep @Subscribe methods reflectable in"
                                    + " ForgeReflection (browser-engine/src/wasmShim).");
                        }
                    }
                }
                if (any) {
                    subscribers++;
                }
            }
        }
        if (subscribers == 0) {
            agent.getDiagnostics().error(null, "Reflection check: no object with a @Subscribe method reaches "
                    + REGISTER + ". The engine's event subscribers moved; update " + ReflectedClasses.class.getName()
                    + " (browser-engine/src/wasmShim).");
        }
        counts.add("EventBus subscribers " + subscribers + " (" + subscribed + " methods)");
        nanos += System.nanoTime() - started;
        System.out.printf("teavm: reflected classes kept: %s, %d ms%n", String.join(", ", counts), nanos / 1_000_000);
    }
}
