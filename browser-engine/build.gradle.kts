import java.util.zip.ZipFile

plugins {
    alias(libs.plugins.kotlin.jvm)
    alias(libs.plugins.kotlin.serialization)
    alias(libs.plugins.ktlint)
}

val repository = layout.projectDirectory.dir("..")

repositories {
    maven { url = uri(repository.dir("leyline/forge/.m2-local")) }
    mavenCentral()
}

kotlin { jvmToolchain(21) }

/** Libraries the browser engine never reaches. Browser Local runs only matches, Limited and puzzles. */
fun Configuration.pruneForBrowser() {
    exclude(group = "org.jetbrains.exposed")
    exclude(group = "org.xerial", module = "sqlite-jdbc")
    exclude(group = "io.netty")
    exclude(group = "org.eclipse.jetty")
    exclude(group = "at.yawk.lz4")
    exclude(group = "org.yaml", module = "snakeyaml")
    exclude(group = "com.google.protobuf", module = "protobuf-java-util")
    exclude(group = "org.jupnp", module = "org.jupnp.support")
    exclude(group = "com.apptasticsoftware", module = "rssreader")
    exclude(group = "org.tinylog", module = "slf4j-tinylog")
    // Browser Local has no Quest, Gauntlet, or Tournament persistence.
    exclude(group = "com.thoughtworks.xstream")
    exclude(group = "xmlpull")
    exclude(group = "io.github.x-stream")
    // Browser Local uses its own catalog and never runs Forge download helpers.
    exclude(group = "com.google.code.gson")
    // These annotations have no runtime behavior.
    exclude(group = "com.google.code.findbugs", module = "jsr305")
    exclude(group = "com.google.errorprone", module = "error_prone_annotations")
    exclude(group = "com.google.j2objc", module = "j2objc-annotations")
    exclude(group = "org.checkerframework", module = "checker-qual")
}

// Every class path, tests and build-time indexes included, is the shipped engine's.
configurations.configureEach { pruneForBrowser() }

dependencies {
    implementation("leyline:engine:0")
    implementation("leyline:domain:0")
    implementation("leyline:gre-proto:0")
    implementation(libs.serialization.json)
    testImplementation(kotlin("test"))
}

val draftGuides = repository.dir("content/draft-guides")

tasks.test {
    inputs.dir(draftGuides)
    inputs.dir(repository.dir("content/decks"))
    systemProperty("forge.web.draftGuides", draftGuides.asFile.absolutePath)
    useJUnitPlatform()
    systemProperty("leyline.res.dir", repository.dir("leyline/forge/forge-gui/res").asFile.absolutePath)
    systemProperty("forge.web.test.root", repository.asFile.absolutePath)
}

// The card catalog archive, its manifest and the image map, from the pinned Forge resources. The index tasks
// read the archive and add their entries to the manifest.
val browserCatalog by tasks.registering(Exec::class) {
    description = "Writes the catalog archive, its manifest and the card image map to client/public/browser-engine/catalog."
    workingDir(repository)
    commandLine("python3", "browser-engine/tools/build-browser-catalog.py")
}

tasks.register<JavaExec>("catalogIndex") {
    dependsOn(tasks.classes, browserCatalog)
    classpath = sourceSets.main.get().runtimeClasspath
    mainClass.set("forge.web.browser.catalog.BrowserCatalogIndex")
    args(repository.dir("client/public/browser-engine/catalog").asFile.absolutePath)
    maxHeapSize = "512m"
}

tasks.register<JavaExec>("cardIndex") {
    dependsOn(tasks.classes, browserCatalog)
    classpath = sourceSets.main.get().runtimeClasspath
    mainClass.set("forge.web.browser.catalog.BrowserCardIndex")
    args(repository.dir("client/public/browser-engine/catalog").asFile.absolutePath)
    inputs.dir(draftGuides)
    args(draftGuides.asFile.absolutePath)
    maxHeapSize = "1g"
}

// The page's Commander rules against Forge's, over the whole catalog: browser-engine/tools/commander-check.ts.
val commanderRules = layout.buildDirectory.dir("commander-check")
val forgeCommanderRules by tasks.registering(JavaExec::class) {
    description = "Writes the card index and what Forge says of every commander's cards and partners."
    classpath = sourceSets.test.get().runtimeClasspath
    mainClass.set("forge.web.browser.catalog.ForgeCommanderRulesKt")
    // Takes a minute, so the build cache answers until the engine, its card scripts or this module change.
    inputs.dir(repository.dir("leyline/forge/forge-gui/res")).withPathSensitivity(PathSensitivity.RELATIVE)
    outputs.dir(commanderRules)
    outputs.cacheIf { true }
    systemProperty("leyline.res.dir", repository.dir("leyline/forge/forge-gui/res").asFile.absolutePath)
    args(commanderRules.get().asFile.absolutePath)
    maxHeapSize = "1g"
}
val commanderCheck by tasks.registering(Exec::class) {
    description = "Add cards must not hide a card Forge accepts, and the page must pair the commanders Forge pairs."
    dependsOn(forgeCommanderRules)
    workingDir(repository)
    commandLine("bun", "browser-engine/tools/commander-check.ts", commanderRules.get().asFile.absolutePath)
}
tasks.check { dependsOn(commanderCheck) }

// WasmGC runtime: the same engine compiled ahead of time with TeaVM. See README.md, "Wasm module interface".
//
// Source sets:
// - wasmShim: class-library replacements and the bytecode transformer TeaVM loads as a plugin. Each class says
//   why it exists. They are on the compiler's class path and the program's.
// - wasmUnsafe: an empty sun.misc.Unsafe, so Guava's fallbacks resolve; compiled into jdk.unsupported.
// - wasm: the module's exports and the classes that replace JVM-only ones for the module.
// - wasmBuild: the compiler driver.
val teavmCompiler: Configuration by configurations.creating
val wasmProgram: Configuration by configurations.creating {
    extendsFrom(configurations.runtimeClasspath.get())
}

dependencies {
    teavmCompiler(libs.teavm.tooling)
    teavmCompiler(libs.teavm.classlib)
    teavmCompiler(libs.teavm.jso.impl)
    teavmCompiler(libs.teavm.extension.spi)
    // The shim transformer rewrites class files with ASM; TeaVM's own copy is relocated.
    teavmCompiler(libs.asm.commons)
}

val wasmShim: SourceSet by sourceSets.creating {
    compileClasspath += teavmCompiler + configurations.runtimeClasspath.get()
}
val wasmUnsafe: SourceSet by sourceSets.creating
val wasm: SourceSet by sourceSets.creating {
    compileClasspath += sourceSets.main.get().output + configurations.runtimeClasspath.get() + teavmCompiler + wasmShim.output
}
val wasmBuild: SourceSet by sourceSets.creating {
    compileClasspath += teavmCompiler + wasmShim.output
}

tasks.named<JavaCompile>(wasmUnsafe.compileJavaTaskName) {
    // A class in a JDK module compiles with --patch-module, which --release forbids.
    options.release.set(null as Int?)
    options.compilerArgs.addAll(listOf("--patch-module", "jdk.unsupported=${wasmUnsafe.java.srcDirs.single()}"))
}

val wasmOptimization = providers.gradleProperty("wasmOptimization").orElse("FULL")
// -PwasmReflectionExclude=<class>: leave one class out of the reflection list, for the parity gate's negative
// control. That module goes to build/wasm-control, so the release, which ships build/wasm, never picks it up.
val wasmReflectionExclude = providers.gradleProperty("wasmReflectionExclude").orElse("")
val wasmOutput = layout.buildDirectory.dir(if (wasmReflectionExclude.get().isEmpty()) "wasm" else "wasm-control")

// The module's class path, in lookup order: the module's own replacements come before the classes they replace.
val wasmProgramFiles: FileCollection =
    files(teavmCompiler, wasmShim.output, wasm.output, wasmUnsafe.output, sourceSets.main.get().output, wasmProgram)

// Each class-path entry's name for the license inventory: a library's group:module and version, or the part of
// this build it comes from.
fun Configuration.artifactNames(): Provider<List<Pair<String, String>>> =
    incoming.artifacts.resolvedArtifacts.map { artifacts ->
        artifacts.map { artifact ->
            val name =
                when (val id = artifact.id.componentIdentifier) {
                    is ModuleComponentIdentifier -> "${id.group}:${id.module}\t${id.version}"
                    is ProjectComponentIdentifier -> "${id.build.buildPath.removePrefix(":")}${id.projectPath}\t-"
                    else -> "${id.displayName}\t-"
                }
            artifact.file.absolutePath to name
        }
    }

val wasmClassPath by tasks.registering {
    val program = wasmProgramFiles
    inputs.files(program)
    val file = layout.buildDirectory.file("wasm-classpath.txt")
    val names = layout.buildDirectory.file("wasm-classpath-names.tsv")
    outputs.files(file, names)
    val libraries = teavmCompiler.artifactNames().zip(wasmProgram.artifactNames()) { a, b -> a + b }
    val own =
        listOf(
            "forge-web:wasm-shim" to wasmShim.output.classesDirs,
            "forge-web:wasm" to wasm.output.classesDirs,
            "forge-web:wasm-unsafe" to wasmUnsafe.output.classesDirs,
            "forge-web:browser-engine" to sourceSets.main.get().output.classesDirs,
        ).flatMap { (name, dirs) -> dirs.files.map { it.absolutePath to "$name\t-" } }
    doLast {
        file.get().asFile.writeText(program.files.joinToString("\n") { it.absolutePath })
        val known = (own + libraries.get()).toMap()
        names.get().asFile.writeText(
            program.files.joinToString("") { "${it.absolutePath}\t${known[it.absolutePath] ?: "unknown\t-"}\n" },
        )
    }
}

// The module's license inventory: every library with a class in the module must have a row in
// wasm-licenses.tsv, and every row must still name one. TeaVM lists the classes it compiled; each is traced to
// the first class-path entry that holds it, in the compiler's lookup order. A JDK class TeaVM implements is found
// under its class-library name (java.util.HashMap: org.teavm.classlib.java.util.THashMap), in this build's own
// replacements first. A JDK class TeaVM's class library lacks is compiled from the compiling JDK itself
// (openjdk:java.base). The report, with class counts and versions, goes to build/wasm-licenses.tsv.
val wasmLicenses by tasks.registering {
    description = "Checks that every library compiled into the Wasm module has a row in wasm-licenses.tsv."
    val classes = wasmOutput.map { it.file("engine-wasm.wasm.classes.txt") }
    val names = layout.buildDirectory.file("wasm-classpath-names.tsv")
    val inventory = layout.projectDirectory.file("wasm-licenses.tsv")
    val report = layout.buildDirectory.file("wasm-licenses.tsv")
    inputs.files(classes, names, inventory)
    outputs.file(report)
    doLast {
        val entries =
            names.get().asFile.readLines().filter { it.isNotBlank() }.map { line ->
                val (path, name, version) = line.split('\t')
                Triple(File(path), name, version)
            }
        val contents =
            entries.map { (file, _, _) ->
                if (file.isDirectory) {
                    file.walkTopDown().filter { it.isFile }.map { it.relativeTo(file).invariantSeparatorsPath }.toSet()
                } else if (file.isFile) {
                    ZipFile(file).use { zip -> zip.entries().asSequence().map { it.name }.toSet() }
                } else {
                    emptySet()
                }
            }
        val own = entries.indices.filter { entries[it].second.startsWith("forge-web:") }

        fun owner(
            path: String,
            ownFirst: Boolean,
        ): Int? {
            val order = if (ownFirst) own + entries.indices.filterNot { it in own } else entries.indices.toList()
            return order.firstOrNull { path in contents[it] }
        }
        // Classes in this build's own source that keep another work's license (see NOTICE).
        val carved =
            listOf("TimSort", "ComparableTimSort").map { "forge.web.wasm.shim.openjdk.$it" to "openjdk:sources" }
        val counts = sortedMapOf<String, Int>()
        val versions = mutableMapOf<String, String>()
        val untraced = mutableListOf<String>()

        fun trace(name: String): Int? {
            val path = name.replace('.', '/') + ".class"
            val mapped =
                name.substringBeforeLast('.', "").replace('.', '/').let { pkg ->
                    "org/teavm/classlib/$pkg/T${name.substringAfterLast('.')}.class"
                }
            return owner(path, false) ?: owner(mapped, true)
        }
        for (name in classes.get().asFile.readLines().filter { it.isNotBlank() }) {
            val special = carved.firstOrNull { name == it.first || name.startsWith(it.first + "$") }?.second
            // A class TeaVM generates (a lambda, an annotation's implementation) belongs to its enclosing class.
            var enclosing = name
            var index = trace(enclosing)
            while (index == null && '$' in enclosing.substringAfterLast('.')) {
                enclosing = enclosing.substringBeforeLast('$')
                index = trace(enclosing)
            }
            // TeaVM compiles a JDK class its class library lacks from the compiling JDK's own bytecode.
            val jdk = index == null && ClassLoader.getPlatformClassLoader().getResource(name.replace('.', '/') + ".class") != null
            val library =
                special ?: index?.let { entries[it].second } ?: "openjdk:java.base".takeIf { jdk } ?: run {
                    untraced += name
                    continue
                }
            counts[library] = (counts[library] ?: 0) + 1
            index?.let { if (special == null) versions[library] = entries[it].third }
        }
        val rows =
            inventory.asFile.readLines().filter { it.isNotBlank() && !it.startsWith("#") }.associate { line ->
                val columns = line.split('\t')
                columns[0] to columns.getOrElse(1) { "" }
            }
        report.get().asFile.writeText(
            "# library\tversion\tclasses\tlicense\n" +
                counts.entries.joinToString("") { (library, count) ->
                    "$library\t${versions[library] ?: "-"}\t$count\t${rows[library] ?: "MISSING"}\n"
                },
        )
        val missing = counts.keys.filter { rows[it].isNullOrBlank() }
        val stale = rows.keys.filter { it !in counts }
        val problems =
            missing.map { "$it ${versions[it] ?: ""} has ${counts[it]} classes in the module but no row in wasm-licenses.tsv" } +
                stale.map { "$it has a row in wasm-licenses.tsv but no class in the module" } +
                untraced.take(20).map { "$it is in the module but in no class-path entry" }
        if (problems.isNotEmpty()) {
            throw GradleException(
                "Wasm license inventory (report: ${report.get().asFile}):\n" + problems.joinToString("\n") { "  $it" } +
                    "\nAdd or remove the rows in browser-engine/wasm-licenses.tsv and update NOTICE.",
            )
        }
    }
}

val wasmModule by tasks.registering(JavaExec::class) {
    description =
        "Compiles BrowserRuntime to build/wasm: engine-wasm.wasm, its gzip copy and TeaVM's loader " +
        "(-PwasmOptimization=SIMPLE|ADVANCED|FULL)."
    classpath = wasmBuild.output + teavmCompiler + wasmShim.output
    mainClass.set("forge.web.wasm.compiler.WasmCompile")
    val out = wasmOutput
    // A strict build reports every diagnostic; the task fails on any of them.
    inputs.files(wasmClassPath)
    inputs.files(wasmProgramFiles).withNormalizer(ClasspathNormalizer::class)
    inputs.files(wasmBuild.output, wasmShim.output)
    inputs.property("optimization", wasmOptimization)
    outputs.dir(out)
    args(
        "forge.web.wasm.WasmEngine",
        layout.buildDirectory.file("wasm-classpath.txt").get().asFile.absolutePath,
        out.get().asFile.absolutePath,
        "engine-wasm.wasm",
        wasmOptimization.get(),
    )
    // -PwasmNames=true keeps function names for debugging; the release has none.
    systemProperty("forge.wasm.names", providers.gradleProperty("wasmNames").orElse("false").get())
    inputs.property("names", providers.gradleProperty("wasmNames").orElse("false"))
    systemProperty("forge.wasm.reflectionExclude", wasmReflectionExclude.get())
    inputs.property("reflectionExclude", wasmReflectionExclude)
    systemProperty("forge.wasm.shimClasses", wasmShim.java.classesDirectory.get().asFile.absolutePath)
    // Measured peak: see README.md. Fits a 16 GB runner with room for Gradle.
    maxHeapSize = providers.gradleProperty("wasmHeap").orElse("4g").get()
    finalizedBy(wasmLicenses)
}

// Everything the browser loads, in client/public/browser-engine: `bun run browser:assets`, which Web CI and
// publication run. The release script adds the worker and writes release.json over the catalog, the indexes and
// the module this build compiled.
tasks.register<Exec>("browserAssets") {
    description = "Builds the catalog, its indexes, the Wasm module, the worker and release.json."
    dependsOn("catalogIndex", "cardIndex", wasmModule, wasmLicenses)
    workingDir(repository)
    commandLine("node", "browser-engine/tools/build-browser-release.mjs")
}

// Wasm parity gate: `bun run engine:wasm-parity`. The JVM recorder plays wasm-parity/games.tsv through
// BrowserRuntime with Leyline's scripted seat; the Node script replays its client messages through the module;
// `compare` checks the frames. Leyline's scripted seat lives in its engine's harness classes.
val leylineHarness =
    files(repository.dir("leyline/engine/build/classes/kotlin/harness")) {
        builtBy(gradle.includedBuild("leyline").task(":engine:harnessClasses"))
    }
val wasmParity: SourceSet by sourceSets.creating {
    compileClasspath += sourceSets.main.get().output + configurations.runtimeClasspath.get() + leylineHarness
}
val wasmParityClassPath = wasmParity.output + sourceSets.main.get().output + leylineHarness + wasmProgram
val wasmParityRoot = layout.buildDirectory.dir("wasm-parity")

// Records the parity games on the JVM into wasm-parity/<dir>. Two recordings of one matrix are the wide run's
// control: a game whose JVM recordings differ is the JVM's own nondeterminism, not a module fault.
fun JavaExec.wasmParityRecording(dir: String) {
    classpath = wasmParityClassPath
    mainClass.set("forge.web.wasm.parity.WasmParityKt")
    val out = wasmParityRoot.map { it.dir(dir) }
    val publishedPuzzles = repository.dir("server/puzzle-seed").asFile
    args(
        "record",
        repository.dir("client/public/browser-engine/catalog").asFile.absolutePath,
        repository.dir("leyline/data/decks").asFile.absolutePath,
        // -PwasmParityGames=<file> runs another matrix: for iteration, or a wide matrix
        // (browser-engine/tools/wasm-parity-matrix.ts).
        providers
            .gradleProperty("wasmParityGames")
            .map { file(it).absolutePath }
            .orElse(layout.projectDirectory.file("wasm-parity/games.tsv").asFile.absolutePath)
            .get(),
        out.get().asFile.absolutePath,
        // Every puzzle the browser journeys and the original challenges can start, played to its first prompt.
        repository.dir("e2e/fixtures").asFile.absolutePath,
        publishedPuzzles.absolutePath,
        repository.dir("leyline/data/puzzles").asFile.absolutePath,
    )
    // -PwasmParityKeepGoing=true skips a game the JVM cannot start or finish instead of failing; for wide matrices.
    systemProperty("wasmParity.keepGoing", providers.gradleProperty("wasmParityKeepGoing").getOrElse("false"))
    maxHeapSize = "2g"
    // It reads the catalog manifest's index and card-name entries, which catalogIndex writes.
    dependsOn("catalogIndex")
    doFirst {
        require(publishedPuzzles.listFiles { file -> file.extension == "pzl" }?.isNotEmpty() == true) {
            "No published puzzle seeds at $publishedPuzzles"
        }
        out.get().asFile.deleteRecursively()
    }
}

val wasmParityRecord by tasks.registering(JavaExec::class) {
    description = "Plays the parity games on the JVM through BrowserRuntime and records frames and client messages."
    wasmParityRecording("jvm")
}

// -PwasmModuleDir=<dir>: the gate plays a module that is already built instead of compiling one. Web CI hands it the
// engine the run built, after tools/ci/engine-cache.mjs has checked it against its key.
val wasmBuiltModule = providers.gradleProperty("wasmModuleDir")
val wasmGateModule = wasmBuiltModule.map { file(it) }.orElse(wasmOutput.map { it.asFile })

fun Task.needsWasmModule() {
    if (!wasmBuiltModule.isPresent) dependsOn(wasmModule)
}

val wasmParityReplay by tasks.registering(Exec::class) {
    description = "Replays the recorded client messages through the WasmGC module in Node."
    dependsOn(wasmParityRecord)
    needsWasmModule()
    workingDir(repository)
    val out = wasmParityRoot.map { it.dir("wasm") }
    commandLine(
        "node",
        "browser-engine/tools/wasm-parity.ts",
        "--jvm",
        wasmParityRoot.get().dir("jvm").asFile.absolutePath,
        "--out",
        out.get().asFile.absolutePath,
        "--module",
        wasmGateModule.get().absolutePath,
    )
    doFirst { out.get().asFile.deleteRecursively() }
}

// A replayed match must reach the same game whatever the device's speed: browser-engine/tools/wasm-ai-replay.ts.
val wasmAiReplay by tasks.registering(Exec::class) {
    description = "Plays one AI-vs-AI game on the AI's real and a scaled clock; each replays on the other with the same frames."
    dependsOn("catalogIndex")
    needsWasmModule()
    mustRunAfter(wasmParityReplay)
    workingDir(repository)
    commandLine("node", "browser-engine/tools/wasm-ai-replay.ts", "--module", wasmGateModule.get().absolutePath)
}

// A copy of the engine must play on like the engine it was taken from: browser-engine/tools/wasm-copy.ts.
val wasmCopyReplay by tasks.registering(Exec::class) {
    description = "Moves two recorded games to a fresh engine between answers; every frame must stay the same."
    dependsOn(wasmParityRecord)
    needsWasmModule()
    mustRunAfter(wasmAiReplay)
    workingDir(repository)
    commandLine(
        "node",
        // V8 optimizes each of the check's engines anew, for minutes, and runs out of memory for the code.
        "--liftoff-only",
        "browser-engine/tools/wasm-copy.ts",
        "--jvm",
        wasmParityRoot.get().dir("jvm").asFile.absolutePath,
        "--module",
        wasmGateModule.get().absolutePath,
    )
}

tasks.register<JavaExec>("wasmParity") {
    description = "Wasm parity gate: the module must play every game of wasm-parity/games.tsv as the JVM does."
    dependsOn(wasmParityReplay, wasmAiReplay, wasmCopyReplay)
    classpath = wasmParityClassPath
    mainClass.set("forge.web.wasm.parity.WasmParityKt")
    args(
        "compare",
        wasmParityRoot.get().dir("jvm").asFile.absolutePath,
        wasmParityRoot.get().dir("wasm").asFile.absolutePath,
        wasmParityRoot.get().file("verdicts.tsv").asFile.absolutePath,
    )
}

val wasmParityControlRecord by tasks.registering(JavaExec::class) {
    description = "Records the parity games on the JVM a second time, for the JVM-to-JVM control."
    wasmParityRecording("jvm-control")
    mustRunAfter(wasmParityRecord)
}

tasks.register<JavaExec>("wasmParityControl") {
    description = "Compares two JVM recordings of the parity matrix: games that differ are the JVM's own nondeterminism."
    dependsOn(wasmParityRecord, wasmParityControlRecord)
    mustRunAfter("wasmParity")
    classpath = wasmParityClassPath
    mainClass.set("forge.web.wasm.parity.WasmParityKt")
    args(
        "compare",
        wasmParityRoot.get().dir("jvm").asFile.absolutePath,
        wasmParityRoot.get().dir("jvm-control").asFile.absolutePath,
        wasmParityRoot.get().file("control-verdicts.tsv").asFile.absolutePath,
    )
}
