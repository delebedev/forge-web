package forge.web.wasm.shim;

import java.lang.reflect.Constructor;
import java.util.LinkedHashSet;
import java.util.Set;
import org.teavm.dependency.AbstractDependencyListener;
import org.teavm.dependency.DependencyAgent;
import org.teavm.dependency.MethodDependency;
import org.teavm.dependency.MethodDependencyInfo;
import org.teavm.model.ClassReader;
import org.teavm.model.ElementModifier;
import org.teavm.model.MethodReader;
import org.teavm.model.MethodReference;
import org.teavm.model.ValueType;
import org.teavm.model.VariableReader;
import org.teavm.model.instructions.AbstractInstructionReader;
import org.teavm.vm.spi.TeaVMHost;
import org.teavm.vm.spi.TeaVMPlugin;

/**
 * Keeps the no-argument constructor of every AI policy class that {@code forge.ai.SpellApiToAi} maps, and fails
 * the build when one is missing.
 * <p>
 * Forge creates each policy with {@code ReflectionUtil.makeDefaultInstanceOf(cls)}. TeaVM keeps a constructor for
 * reflection only for the classes whose {@code Class} values its flow analysis sees reach the receiver of
 * {@code Class.getDeclaredConstructors} ({@code ReflectionDependencyListener}). That flow runs from the table's class
 * literals through Forge's map, and whether the analysis keeps it depends on the order it meets calls elsewhere in
 * the program: one added Leyline call once cut the module's {@code forge.ai.ability} classes from 409 to 192, and the
 * AI failed with "No default constructor". This listener puts the table's classes on that receiver directly, so the
 * kept set follows the table, not the call order. {@link ForgeReflection} still decides which constructors are
 * reflectable; the check in {@link #completing} fails the build if one of the table's is not in the module.
 */
public class AiPolicyConstructors extends AbstractDependencyListener implements TeaVMPlugin {
    static final String TABLE = "forge.ai.SpellApiToAi";
    static final String POLICY = "forge.ai.SpellAbilityAi";
    private static final MethodReference GET_DECLARED_CONSTRUCTORS =
            new MethodReference(Class.class, "getDeclaredConstructors", Constructor[].class);

    private Set<String> policies;
    private long nanos;

    @Override
    public void install(TeaVMHost host) {
        host.add(this);
    }

    /** The concrete {@link #POLICY} subclasses named by class literals in {@link #TABLE}. */
    private Set<String> policies(DependencyAgent agent) {
        if (policies == null) {
            policies = new LinkedHashSet<>();
            ClassReader table = agent.getClassSource().get(TABLE);
            if (table != null) {
                var literals = new AbstractInstructionReader() {
                    @Override
                    public void classConstant(VariableReader receiver, ValueType cst) {
                        if (cst instanceof ValueType.Object object) {
                            String name = object.getClassName();
                            ClassReader cls = agent.getClassSource().get(name);
                            if (cls != null && !cls.hasModifier(ElementModifier.ABSTRACT)
                                    && agent.getClassHierarchy().isSuperType(POLICY, name, false)) {
                                policies.add(name);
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
        }
        return policies;
    }

    @Override
    public void methodReached(DependencyAgent agent, MethodDependency method) {
        if (method.getReference().equals(GET_DECLARED_CONSTRUCTORS)) {
            long started = System.nanoTime();
            for (String policy : policies(agent)) {
                agent.linkClass(policy);
                method.getVariable(0).getClassValueNode().propagate(agent.getType(ValueType.object(policy)));
            }
            nanos += System.nanoTime() - started;
        }
    }

    @Override
    public void completing(DependencyAgent agent) {
        long started = System.nanoTime();
        if (policies(agent).isEmpty()) {
            agent.getDiagnostics().error(null, "AI policy check: found no " + POLICY + " class literal in " + TABLE
                    + ". Its policy table moved or changed shape; update " + AiPolicyConstructors.class.getName()
                    + " (browser-engine/src/wasmShim) to read it.");
            return;
        }
        int kept = 0;
        for (String policy : policies) {
            MethodDependencyInfo constructor = agent.getMethod(new MethodReference(policy, "<init>", ValueType.VOID));
            if (constructor != null && constructor.isUsed()) {
                kept++;
            } else {
                agent.getDiagnostics().error(null, "AI policy check: " + policy + ", which " + TABLE
                        + " maps, has no no-argument constructor in the module, so the browser AI would fail with"
                        + " \"No default constructor\". Keep it reflectable in ForgeReflection's forge.ai.ability rule"
                        + " (browser-engine/src/wasmShim), or give the class a public no-argument constructor.");
            }
        }
        nanos += System.nanoTime() - started;
        System.out.printf("teavm: AI policies: %d of %d constructors kept (%s), %d ms%n",
                kept, policies.size(), TABLE, nanos / 1_000_000);
    }
}
