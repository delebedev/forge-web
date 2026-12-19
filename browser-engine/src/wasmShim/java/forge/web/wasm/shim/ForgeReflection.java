package forge.web.wasm.shim;
import org.teavm.extension.spi.reflection.SimpleReflectionPolicy;
/**
 * What the module keeps for reflection: the constructors Forge calls reflectively (effects, AI logic, triggers,
 * replacements, keywords), Guava EventBus {@code @Subscribe} methods, the {@code IGuiGame} proxy, Leyline's keyword
 * ability ids, and named members read or called by reflection: {@code StaticData}'s print-sheet fields (sealed and
 * draft), {@code GameState.applyGameOnThread} (puzzle start) and the copilot snapshot's fields and methods.
 * {@link ReflectedClasses} fails the build when a class one of Forge's tables maps, or a registered EventBus
 * subscriber, is not reflectable here. {@code forge.wasm.reflectionExclude} leaves classes out, for the parity
 * gate's negative control and to show that check failing.
 */
public class ForgeReflection extends SimpleReflectionPolicy {
    /** Abstract classes excluded: a reflectable abstract constructor makes TeaVM treat the class as instantiable
     *  and try to emit bodies for its unimplemented interface methods (KeywordInstance.getTitle). */
    private ClassPolicy concrete(String pk) {
        return selectClasses(inPackage(pk, true).and(c -> !ABSTRACT.test(c)).and(c -> !EXCLUDED.contains(c.name())));
    }
    /** The {@code @Subscribe} methods of a package's classes, except those left out on purpose. */
    private void subscribers(String pk) {
        selectClasses(inPackage(pk, true).and(c -> !EXCLUDED.contains(c.name())))
                .reflectableMethods(withAnnotation("com.google.common.eventbus.Subscribe"));
    }
    /** One class's members, unless it is left out on purpose. */
    private ClassPolicy member(String name) {
        return EXCLUDED.contains(name) ? selectClasses(c -> false) : selectClass(name);
    }
    /** Classes left out on purpose, for the parity gate's negative control (-PwasmReflectionExclude). */
    private static final java.util.Set<String> EXCLUDED = java.util.Set.of(
            System.getProperty("forge.wasm.reflectionExclude", "").split(","));
    @Override protected void setup() {
        concrete("forge.game.ability.effects").reflectableMembers(named("<init>"));
        concrete("forge.ai.ability").reflectableMembers(named("<init>"));
        concrete("forge.game.trigger").reflectableMembers(named("<init>"));
        concrete("forge.game.replacement").reflectableMembers(named("<init>"));
        concrete("forge.game.keyword").reflectableMembers(named("<init>")); // Keyword.getInstance
        // Guava EventBus discovers subscribers via getDeclaredMethods + @Subscribe.
        subscribers("forge");
        // Leyline: HeadlessGuiBase answers the human-seat GUI interface with a dynamic proxy.
        proxyGroup("forge.gui.interfaces.IGuiGame");
        // Leyline: keyword ability ids are enumerated from the object's public int fields.
        selectClass("leyline.game.data.KeywordAbilityIds").reflectablePublicFields();
        // Leyline subscribes to Forge's EventBus as well.
        subscribers("leyline");
        // Forge Web: BrowserPrintSheets installs lazily built print sheets into StaticData (sealed and draft).
        member("forge.StaticData").reflectableFields(namedEither("printSheets", "blockDataFolder"));
        // Leyline: puzzles start through GameState.applyGameOnThread; the copilot snapshot reads and writes these.
        member("forge.game.GameState").reflectableMethods(named("applyGameOnThread")).reflectableFields(named("idToCard"));
        member("forge.game.zone.Zone").reflectableFields(namedEither("cardsAddedThisTurn", "enteredFromThisTurn"));
        member("forge.game.player.Player").reflectableFields(named("life"));
        member("forge.game.player.PlayerView").reflectableMethods(named("updateLife"));
        member("forge.game.zone.MagicStack").reflectableFields(named("stack"));
    }
}
