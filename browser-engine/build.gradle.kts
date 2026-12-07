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

kotlin { jvmToolchain(17) }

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

if (providers.gradleProperty("browserPrune").orElse("false").get().toBoolean()) {
    configurations.configureEach { pruneForBrowser() }
}

dependencies {
    implementation("leyline:engine:0")
    implementation("leyline:domain:0")
    implementation("leyline:gre-proto:0")
    implementation(libs.serialization.json)
    testImplementation(kotlin("test"))
}

tasks.test {
    useJUnitPlatform()
    systemProperty("leyline.res.dir", repository.dir("leyline/forge/forge-gui/res").asFile.absolutePath)
    systemProperty("forge.web.test.root", repository.asFile.absolutePath)
}

tasks.register<JavaExec>("catalogIndex") {
    dependsOn(tasks.classes)
    classpath = sourceSets.main.get().runtimeClasspath
    mainClass.set("forge.web.browser.catalog.BrowserCatalogIndex")
    javaLauncher.set(javaToolchains.launcherFor { languageVersion.set(JavaLanguageVersion.of(17)) })
    args(repository.dir("public/browser-engine/catalog").asFile.absolutePath)
    maxHeapSize = "512m"
}

tasks.register<JavaExec>("cardIndex") {
    dependsOn(tasks.classes)
    classpath = sourceSets.main.get().runtimeClasspath
    mainClass.set("forge.web.browser.catalog.BrowserCardIndex")
    javaLauncher.set(javaToolchains.launcherFor { languageVersion.set(JavaLanguageVersion.of(17)) })
    args(repository.dir("public/browser-engine/catalog").asFile.absolutePath)
    maxHeapSize = "1g"
}

tasks.register<Sync>("browserDistribution") {
    dependsOn(tasks.jar)
    from(tasks.jar)
    from(configurations.runtimeClasspath)
    into(repository.dir("public/browser-engine/lib"))
    doLast {
        val jars = destinationDir.listFiles().orEmpty().filter { it.extension == "jar" }.sortedBy { it.name }
        destinationDir.resolve("classpath.json").writeText(jars.joinToString(",", "[", "]") { "\"${it.name}\"" })
    }
}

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
    pruneForBrowser()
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
    compileClasspath += sourceSets.main.get().output + configurations.runtimeClasspath.get() + teavmCompiler
}
val wasmBuild: SourceSet by sourceSets.creating {
    compileClasspath += teavmCompiler
}

tasks.named<JavaCompile>(wasmUnsafe.compileJavaTaskName) {
    // A class in a JDK module compiles with --patch-module, which --release forbids.
    options.release.set(null as Int?)
    sourceCompatibility = "17"
    targetCompatibility = "17"
    options.compilerArgs.addAll(listOf("--patch-module", "jdk.unsupported=${wasmUnsafe.java.srcDirs.single()}"))
}

val wasmOptimization = providers.gradleProperty("wasmOptimization").orElse("SIMPLE")
val wasmOutput = layout.buildDirectory.dir("wasm")

// The module's class path, in lookup order: the module's own replacements come before the classes they replace.
val wasmProgramFiles: FileCollection =
    files(teavmCompiler, wasmShim.output, wasm.output, wasmUnsafe.output, sourceSets.main.get().output, wasmProgram)

val wasmClassPath by tasks.registering {
    val program = wasmProgramFiles
    inputs.files(program)
    val file = layout.buildDirectory.file("wasm-classpath.txt")
    outputs.file(file)
    doLast { file.get().asFile.writeText(program.files.joinToString("\n") { it.absolutePath }) }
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
    systemProperty("forge.wasm.shimClasses", wasmShim.java.classesDirectory.get().asFile.absolutePath)
    // Measured peak: see README.md. Fits a 16 GB runner with room for Gradle.
    maxHeapSize = providers.gradleProperty("wasmHeap").orElse("4g").get()
}
