# OpenJDK TimSort

`TimSort.java` and `ComparableTimSort.java` are `java.util.TimSort` and
`java.util.ComparableTimSort` from OpenJDK 17 (`openjdk/jdk17u`,
`src/java.base/share/classes/java/util/`). Only their package declaration and
imports differ from the originals, whose licence headers they keep: GNU General
Public License version 2 with the Classpath Exception.

They are here because the Wasm module must sort exactly as the JVM does.
TeaVM's own `Arrays.sort` is a different stable merge sort. Two stable sorts
agree for every comparator that keeps its contract, but give different orders
for one that breaks it (one that is not transitive, for example), and Forge has
such comparators. A different order changes which card the AI picks.
`JdkSort` (ours) is the entry point the shim transformer patches into TeaVM's
`Arrays.sort(Object[]...)` overloads.

`RandomTemplate` (one package up, ours) carries the body of
`java.util.Random.nextInt(int)` as that method's API documentation specifies
it, so that the module draws the same numbers from a seed as the JVM. It falls
under the same OpenJDK licence.

The repository's root `NOTICE` lists these works with the other third-party
ones.
