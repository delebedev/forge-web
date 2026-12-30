package forge.web.browser.runtime;

import forge.StaticData;
import forge.ai.simulation.AiCardLists;
import forge.ai.simulation.ComboCatalog;
import forge.item.PaperCard;
import java.text.Normalizer;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedList;
import java.util.List;
import java.util.TreeSet;
import java.util.function.IntUnaryOperator;

/**
 * Java exception semantics that Forge relies on, checked the same way on every runtime. Forge catches
 * {@link NullPointerException} and other runtime exceptions in many places; a compiler that turns one of them
 * into a trap, or loses it, changes the game. Each case runs once through a small static method an optimizer can
 * inline and once through a call it cannot resolve statically. One line checks a null check that follows a comparison
 * with the null literal written first ({@code null == x}), which TeaVM's ADVANCED and FULL levels dropped until the
 * shim transformer rewrote such comparisons. One line checks a regex replacement that names a group outside the
 * match, as Forge's X-amount keyword reminders do. Others rotate short lists, the empty one included. Once the catalog is installed, the report also folds every card
 * name with a non-ASCII character as Forge and Leyline do, and checks decklist lines typed without accents. The Wasm parity gate compares this report from the JVM with the module's.
 */
public final class SemanticsCanary {
    private SemanticsCanary() {}

    /** A field the null case reads. */
    static final class Holder {
        int value = 7;

        int value() {
            return value;
        }
    }

    // Inlinable cases: small, static, monomorphic.
    private static int receiver(Holder holder) {
        return holder.value();
    }

    private static int field(Holder holder) {
        return holder.value;
    }

    private static int index(int[] values, int at) {
        return values[at];
    }

    private static int cast(Object value) {
        return ((String) value).length();
    }

    private static int divide(int dividend, int divisor) {
        return dividend / divisor;
    }

    /**
     * A null check in one branch after a comparison with the null literal written first in another, as Forge's
     * {@code null == combat} and {@code combat == null} checks sit in one property method. An optimizer that takes
     * the first comparison to mean "never null" everywhere drops the second check and dereferences null.
     */
    private static int nullLiteralFirst(Holder holder, int mode) {
        if (mode == 1) {
            if (null == holder) {
                return -2;
            }
            return holder.value;
        } else if (mode == 2) {
            if (holder == null) {
                return -1;
            }
            return holder.value();
        }
        return 0;
    }

    /** The same with an operand that is not a plain load: {@code null == (seen = holder)} compiles to {@code dup; astore}. */
    private static int nullLiteralAssigned(Holder holder, int mode) {
        Holder seen;
        if (mode == 1) {
            if (null == (seen = holder)) {
                return -2;
            }
            return seen.value;
        } else if (mode == 2) {
            if (holder == null) {
                return -1;
            }
            return holder.value();
        }
        return 0;
    }

    /** One per case; the array element is chosen at run time, so the call is not resolved statically. */
    private static final IntUnaryOperator[] OPAQUE = {
        n -> receiver(n < 0 ? new Holder() : null),
        n -> field(n < 0 ? new Holder() : null),
        n -> index(new int[n], n),
        n -> cast(n < 0 ? "text" : (Object) Integer.valueOf(n)),
        n -> divide(n, n - n),
    };

    private static final String[] NAMES = {"null-receiver", "null-field", "array-index", "class-cast", "divide-by-zero"};

    /**
     * One line per case and path: `name path: ExceptionSimpleName`, or `name path: none <result>`; then
     * `null-literal-first` and `null-literal-assigned` in the same form, the replacement line, `replace-unmatched-group <result>`, the `rotate` lines, and the
     * catalog lines.
     */
    public static String report() {
        Holder none = null;
        Object number = Integer.valueOf(3);
        int[] empty = new int[1];
        int zero = NAMES.length - NAMES.length;
        StringBuilder out = new StringBuilder();
        for (int i = 0; i < NAMES.length; i++) {
            final int c = i;
            line(out, NAMES[i] + " inline", () -> switch (c) {
                case 0 -> receiver(none);
                case 1 -> field(none);
                case 2 -> index(empty, 1);
                case 3 -> cast(number);
                default -> divide(1, zero);
            });
            line(out, NAMES[i] + " opaque", () -> OPAQUE[c].applyAsInt(1));
        }
        line(out, "null-literal-first", () -> nullLiteralFirst(none, zero + 2));
        line(out, "null-literal-assigned", () -> nullLiteralAssigned(none, zero + 2));
        // A replacement naming a group that took no part in the match appends nothing; Forge's X-amount keyword
        // reminders rely on it. Three matches also cover the matcher's reuse of a parsed replacement.
        out.append("replace-unmatched-group ").append("%d, %2$d, %d".replaceAll("\\%(\\d+\\$)?d", "%$1s")).append('\n');
        rotations(out);
        catalog(out);
        return out.toString();
    }

    /** Collections.rotate over sizes, directions and both kinds of list; Forge rotates an empty one after every player has lost. */
    private static void rotations(StringBuilder out) {
        for (int size = 0; size < 4; size++) {
            for (int distance : new int[] {0, 1, -1, 5, -5, Integer.MIN_VALUE}) {
                List<Integer> array = new ArrayList<>();
                for (int i = 0; i < size; i++) {
                    array.add(i);
                }
                List<Integer> linked = new LinkedList<>(array);
                String name = "rotate " + size + " by " + distance;
                line(out, name, () -> {
                    Collections.rotate(array, distance);
                    Collections.rotate(linked, distance);
                    return 0;
                });
                out.append(array).append(linked).append('\n');
            }
        }
    }

    /**
     * What {@link #aiLists} reports for the archive's AI lists, one line for each file. Forge reads a missing list as
     * an empty one, on the JVM too, so the parity gate checks these lines before it plays. The archive leaves out
     * {@code ai-card-roles.txt} (forge-web#664).
     */
    public static final String AI_LISTS =
            """
            ai-card-roles false
            commander-bracket-combos [Tidespout Tyrant + Sol Ring]
            ai-commander-combos [Devoted Druid + Melira, Sylvok Outcast]
            ai-combos true
            """;

    /** One known entry from each AI list. */
    public static String aiLists() {
        return "ai-card-roles " + AiCardLists.has(AiCardLists.Role.STORM_PAYOFF, "Grapeshot")
                + "\ncommander-bracket-combos " + pairs("Tidespout Tyrant", "Sol Ring")
                + "\nai-commander-combos " + pairs("Devoted Druid", "Melira, Sylvok Outcast")
                + "\nai-combos " + !ComboCatalog.inNames(List.of("Splinter Twin", "Pestermite")).isEmpty() + "\n";
    }

    private static List<AiCardLists.Pair> pairs(String first, String second) {
        return AiCardLists.combosIn(AiCardLists.deckKeys(List.of(first, second)));
    }

    /** Decklist lines that name accented cards without their accents. */
    private static final String UNACCENTED_DECK =
            "4 Deja Vu\n4 Dandan\n2 Juzam Djinn\n1 Barad-dur\n1 Aether Vial\n1 Lim-Dul's Vault\n";

    private static void catalog(StringBuilder out) {
        StaticData data = StaticData.instance();
        if (data == null) {
            return;
        }
        out.append(aiLists());
        // The catalog loads cards lazily; folding every name needs all of them. Run this after the games.
        data.ensureAllCardsLoaded();
        TreeSet<String> names = new TreeSet<>();
        for (PaperCard card : data.getCommonCards().getUniqueCards()) {
            String name = card.getName();
            for (int i = 0; i < name.length(); i++) {
                if (name.charAt(i) > 127) {
                    names.add(name);
                    break;
                }
            }
        }
        for (String name : names) {
            // Forge's AI card lists strip marks after NFD; Leyline's loose deck names keep letters and digits.
            String stripped = Normalizer.normalize(name, Normalizer.Form.NFD).replaceAll("\\p{M}+", "");
            StringBuilder loose = new StringBuilder();
            for (char c : Normalizer.normalize(name.replace("Æ", "Ae").replace("æ", "ae"), Normalizer.Form.NFD)
                    .toLowerCase().toCharArray()) {
                if (Character.isLetterOrDigit(c)) {
                    loose.append(c);
                }
            }
            out.append("fold ").append(name).append(" | ").append(stripped).append(" | ").append(loose).append('\n');
        }
        out.append("decklist ").append(BrowserRuntime.decklist(UNACCENTED_DECK, "constructed", true)).append('\n');
    }

    private interface Case {
        int run();
    }

    private static void line(StringBuilder out, String name, Case body) {
        out.append(name).append(": ");
        try {
            out.append("none ").append(body.run());
        } catch (RuntimeException caught) {
            // By type, not class name: a compiled module need not keep names.
            out.append(caught instanceof NullPointerException ? "NullPointerException"
                    : caught instanceof ArrayIndexOutOfBoundsException ? "ArrayIndexOutOfBoundsException"
                    : caught instanceof ClassCastException ? "ClassCastException"
                    : caught instanceof ArithmeticException ? "ArithmeticException"
                    : "other RuntimeException");
        }
        out.append('\n');
    }
}
