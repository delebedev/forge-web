package forge.web.wasm.compiler;

import java.io.File;
import java.io.IOException;
import java.io.PrintWriter;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import org.teavm.diagnostics.DefaultProblemTextConsumer;
import org.teavm.diagnostics.Problem;
import org.teavm.tooling.ConsoleTeaVMToolLog;
import org.teavm.tooling.TeaVMProblemRenderer;
import org.teavm.tooling.TeaVMTargetType;
import org.teavm.tooling.TeaVMTool;
import org.teavm.tooling.builder.RenderedProblem;
import org.teavm.vm.TeaVMOptimizationLevel;

/**
 * Compiles the browser engine to a WasmGC module with TeaVM.
 * Arguments: main class, class-path file (one entry per line), output directory, file name, optimization level.
 * Strict mode and cooperative threads are always on. Any diagnostic fails the build; the full report is written
 * next to the module. Next to the module it also writes a gzip copy, which the release step re-encodes as brotli
 * (browser-engine/tools/browser-release-objects.mjs), and TeaVM's loader.
 */
public final class WasmCompile {
    private WasmCompile() {}

    public static void main(String[] args) throws IOException {
        TeaVMTool tool = new TeaVMTool();
        tool.setTargetType(TeaVMTargetType.WEBASSEMBLY_GC);
        tool.setMainClass(args[0]);
        List<File> classPath = new ArrayList<>();
        for (String entry : Files.readAllLines(new File(args[1]).toPath())) {
            if (!entry.isBlank()) {
                classPath.add(new File(entry));
            }
        }
        tool.setClassPath(classPath);
        File out = new File(args[2]);
        out.mkdirs();
        tool.setTargetDirectory(out);
        tool.setTargetFileName(args[3]);
        tool.setOptimizationLevel(TeaVMOptimizationLevel.valueOf(args[4]));
        // Strict keeps Java's exceptions (null receivers, bounds, casts); without it those trap.
        tool.setStrict(true);
        // Leyline hands control between the engine thread and the receiving thread with blocking waits.
        tool.setAsyncEnabled(true);
        // Obfuscation drops the module's name section (exports keep their names). The section only helps
        // debugging, and Firefox warns that TeaVM writes an invalid function index into it.
        tool.setObfuscated(!Boolean.getBoolean("forge.wasm.names"));
        tool.setDebugInformationGenerated(false);
        // What HeapImage's numbers mean in this module.
        System.setProperty("forge.wasm.heapImageNotes", new File(out, "heap-image.tsv").getPath());
        tool.setLog(new ConsoleTeaVMToolLog(false));
        long started = System.currentTimeMillis();
        try {
            tool.generate();
        } catch (Exception error) {
            throw new IllegalStateException("TeaVM failed", error);
        }
        List<Problem> problems = tool.getProblemProvider().getProblems();
        try (PrintWriter report = new PrintWriter(new File(out, args[3] + ".problems.txt"))) {
            if (tool.getDependencyInfo() != null) {
                for (RenderedProblem problem : TeaVMProblemRenderer.render(tool.getDependencyInfo().getCallGraph(), tool.getProblemProvider())) {
                    report.println(problem.getSeverity() + ": " + problem.getText());
                    report.println(problem.getStackTrace());
                }
            }
        }
        // Every class compiled into the module, for the license inventory (wasmLicenses in build.gradle.kts).
        if (tool.getClasses() != null) {
            Files.write(new File(out, args[3] + ".classes.txt").toPath(), tool.getClasses().stream().sorted().toList());
        }
        // A probed class that moved or left the module would drop its busy marks silently.
        for (String probe : forge.web.wasm.shim.ShimTransformer.BUSY_PROBES) {
            String owner = probe.substring(0, probe.lastIndexOf('.')).replace('/', '.');
            if (tool.getClasses() == null || !tool.getClasses().contains(owner)) {
                System.err.println("busy probe " + probe + ": class " + owner + " is not in the module");
                System.exit(1);
            }
        }
        System.out.printf("teavm: %d classes, %d diagnostics, %d s, heap limit %d MB%n",
                tool.getClasses() == null ? 0 : tool.getClasses().size(), problems.size(),
                (System.currentTimeMillis() - started) / 1000, Runtime.getRuntime().maxMemory() >> 20);
        if (!problems.isEmpty()) {
            for (Problem problem : problems) {
                DefaultProblemTextConsumer text = new DefaultProblemTextConsumer();
                problem.render(text);
                System.err.println(problem.getSeverity() + ": " + text.getText());
            }
            System.exit(1);
        }
        File module = new File(out, args[3]);
        exportFunctionTable(module.toPath());
        File gzip = new File(out, args[3] + ".gz");
        try (java.io.InputStream in = new java.io.FileInputStream(module);
                java.util.zip.GZIPOutputStream zip = new java.util.zip.GZIPOutputStream(new java.io.FileOutputStream(gzip), 1 << 16) {
                    { def.setLevel(java.util.zip.Deflater.BEST_COMPRESSION); }
                }) {
            in.transferTo(zip);
        }
        // TeaVM's loader for WasmGC modules ships inside its compiler.
        try (java.io.InputStream loader = WasmCompile.class.getClassLoader().getResourceAsStream("org/teavm/backend/wasm/wasm-gc-runtime.js")) {
            Files.copy(loader, new File(out, "engine-wasm-runtime.js").toPath(), java.nio.file.StandardCopyOption.REPLACE_EXISTING);
        }
        System.out.printf("teavm: %s %d bytes, gzip %d bytes%n", args[3], module.length(), gzip.length());
    }

    /**
     * Exports the module's function table as {@code heapImage.functions}, for the host side of
     * {@link forge.web.wasm.shim.HeapImage}; TeaVM can write a table but not export one.
     */
    static void exportFunctionTable(Path module) throws IOException {
        byte[] bytes = Files.readAllBytes(module);
        boolean table = false;
        for (int at = 8; at < bytes.length;) {
            int section = bytes[at];
            int[] size = leb(bytes, at + 1);
            int end = size[1] + size[0];
            table |= section == 4;
            if (section == 7 && table) {
                int[] count = leb(bytes, size[1]);
                byte[] name = "heapImage.functions".getBytes(java.nio.charset.StandardCharsets.UTF_8);
                var body = new java.io.ByteArrayOutputStream();
                body.write(leb(count[0] + 1));
                body.write(bytes, count[1], end - count[1]);
                body.write(name.length);
                body.write(name);
                body.write(1);
                body.write(0);
                try (var output = new java.io.BufferedOutputStream(Files.newOutputStream(module))) {
                    output.write(bytes, 0, at + 1);
                    output.write(leb(body.size()));
                    body.writeTo(output);
                    output.write(bytes, end, bytes.length - end);
                }
                return;
            }
            at = end;
        }
    }

    /** The number at {@code at} and the position after it. */
    private static int[] leb(byte[] bytes, int at) {
        int value = 0;
        for (int shift = 0;; shift += 7) {
            byte b = bytes[at++];
            value |= (b & 0x7f) << shift;
            if (b >= 0) {
                return new int[] {value, at};
            }
        }
    }

    private static byte[] leb(int value) {
        var out = new java.io.ByteArrayOutputStream();
        for (; (value & ~0x7f) != 0; value >>>= 7) {
            out.write(value | 0x80);
        }
        out.write(value);
        return out.toByteArray();
    }
}
