package forge.web.wasm.parity

import forge.util.AITimeoutTracker
import forge.web.browser.runtime.BrowserCallbacks
import forge.web.browser.runtime.BrowserRuntime
import forge.web.browser.runtime.MonitorCanary
import forge.web.browser.runtime.SemanticsCanary
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import wotc.mtgo.gre.external.messaging.Messages.AnnotationInfo
import wotc.mtgo.gre.external.messaging.Messages.AuthenticateRequest
import wotc.mtgo.gre.external.messaging.Messages.ClientMessageType
import wotc.mtgo.gre.external.messaging.Messages.ClientToGREMessage
import wotc.mtgo.gre.external.messaging.Messages.ClientToMatchDoorConnectRequest
import wotc.mtgo.gre.external.messaging.Messages.ClientToMatchServiceMessage
import wotc.mtgo.gre.external.messaging.Messages.ClientToMatchServiceMessageType
import wotc.mtgo.gre.external.messaging.Messages.GREToClientMessage
import wotc.mtgo.gre.external.messaging.Messages.MatchGameRoomStateType
import wotc.mtgo.gre.external.messaging.Messages.MatchServiceToClientMessage
import wotc.mtgo.gre.external.messaging.Messages.ResultType
import java.io.File
import java.util.Base64
import java.util.zip.GZIPInputStream
import kotlin.system.exitProcess

/**
 * The JVM half of the Wasm parity gate. `record` plays the game matrix through [BrowserRuntime], the entry
 * the Wasm module exports, with Leyline's scripted seat on each human seat, and writes every game's frames
 * and the client messages it sent. `browser-engine/tools/wasm-parity.ts` replays those messages through the module.
 * `compare` then checks the two.
 *
 * ```
 * record <catalog dir> <decks dir> <games.tsv> <out dir> [puzzle dir...]
 * compare <jvm dir> <wasm dir> [verdicts.tsv]
 * ```
 *
 * Files per game: `<name>.frames` (one base64 frame per line) and `<name>.inputs` (`afterFrames<TAB>base64<TAB>seat`). Friends rows also have a `<name>.guest.frames` stream.
 * Both sides write `<name>.outcome` (`completed`, or what went wrong; the module's adds any `ai-timeout` events).
 * The JVM's lets `compare` take a second JVM recording as its other side, the wide run's control.
 * For an [AI_LIMIT] row both sides also write `<name>.timeouts`, one `ai-timeout` payload per line.
 * Both sides also write `canary.txt` ([SemanticsCanary]), `monitor.txt` ([MonitorCanary]) and `limited.txt`.
 */
fun main(args: Array<String>) {
    when (args.firstOrNull()) {
        "record" -> record(File(args[1]), File(args[2]), File(args[3]), File(args[4]), args.drop(5).map(::File))
        "compare" -> if (!compare(File(args[1]), File(args[2]), args.getOrNull(3)?.let(::File))) exitProcess(1)
        else -> error("usage: record <catalog> <decks> <games.tsv> <out> | compare <jvm> <wasm> [verdicts.tsv]")
    }
    exitProcess(0)
}

/** A game of the matrix: `ai-vs-ai` has two AI seats; `constructed` puts the scripted seat on seat 1. */
class ParityGame(
    val name: String,
    val seed: Int,
    val deck1: String,
    val deck2: String,
    val gameType: String,
)

fun readGames(file: File): List<ParityGame> =
    file
        .readLines()
        .map { it.trim() }
        .filter { it.isNotEmpty() && !it.startsWith("#") }
        .map { line ->
            val (name, seed, deck1, deck2, type) = line.split('\t')
            require(type in setOf("ai-vs-ai", "constructed", "puzzle", FRIENDS, PUZZLE_START, AI_LIMIT, LATE_AI)) {
                "unknown game type in $line"
            }
            ParityGame(name, seed.toInt(), deck1, deck2, type)
        }

private const val FRIENDS = "human-vs-human"

/** A row with this in its name must end as a draw, for both people in a friends game. */
private const val DRAWN = "-drawn-"

/**
 * A puzzle that both sides start and play only up to the first prompt for seat 1, then compare. The recorder adds
 * one such row for every puzzle in the directories it is given: the journeys' fixtures, the bundled challenges and
 * Leyline's puzzles, which the journeys also start, so a puzzle the module cannot set up fails here rather than in a
 * browser.
 */
const val PUZZLE_START = "puzzle-start"
private const val PUZZLE_START_SEED = 1

/**
 * An AI-vs-AI game at a one-second AI limit, which each side plays on its own: where a decision is cut off depends
 * on the clock, so the frames are not compared. Each side must report an `ai-timeout` and then play on, which
 * shows that the cut-off decision's fallback is a legal answer.
 */
const val AI_LIMIT = "ai-limit"
const val LOW_AI_LIMIT_SECONDS = 1

/** How many times as fast the AI's clock runs in an [AI_LIMIT] game, so that a fast machine is cut off too. */
const val LOW_AI_LIMIT_CLOCK = 100L

/**
 * A puzzle the JVM records as usual. The module replays it with its first AI decision held longer than Leyline's
 * 15 s priority wait, so the player's receive returns before the AI has answered and every later update reaches
 * the page from Leyline's delivery thread. The frames must still match.
 */
const val LATE_AI = "late-ai"

/** How many frames a side must play after its first `ai-timeout` in an [AI_LIMIT] game. */
const val FRAMES_AFTER_AI_TIMEOUT = 20

/** The AI's per-decision limit on both sides, far past any decision, so that no limit changes a game. */
const val AI_LIMIT_SECONDS = 600
private const val WAIT_MS = 600_000L
private const val START_WAIT_MS = 60_000L
private const val MAX_ANSWERS = 3000

private fun record(
    catalog: File,
    decks: File,
    gamesFile: File,
    out: File,
    puzzleDirs: List<File>,
) {
    out.mkdirs()
    val starts =
        puzzleDirs
            .flatMap { dir ->
                dir
                    .listFiles { file -> file.extension == "pzl" }
                    .orEmpty()
                    .sortedBy { it.name }
                    .map { dir to it }
            }
            .joinToString("") { (dir, file) ->
                // The directory's name keeps ids apart when two directories hold puzzles of the same name.
                val id = "start-${dir.name}-" + file.nameWithoutExtension.lowercase().replace(Regex("[^a-z0-9]+"), "-").trim('-')
                "$id\t$PUZZLE_START_SEED\t${decks.toPath().relativize(file.toPath())}\t-\t$PUZZLE_START\n"
            }
    val matrix = File(out, "games.tsv")
    matrix.writeText(gamesFile.readText().trimEnd() + "\n" + starts)
    val frames = Frames()
    BrowserCallbacks.listen({ event, data ->
        when (event) {
            "ai-timeout" -> frames.aiTimeout(data)
            "error", "match-error" -> System.err.println("$event: $data")
        }
    }) { _, seat, frame -> frames.add(seat, frame) }
    val catalogVersion = initialize(catalog, File(out, "engine-root"))
    // Both sides play this catalog, so comparing their canaries would not show a list that it lacks.
    val aiLists = SemanticsCanary.aiLists()
    check(aiLists == SemanticsCanary.AI_LISTS) { "The catalog does not hold the expected AI card lists. Found:\n$aiLists" }
    val skipped = ArrayList<Pair<ParityGame, String>>()
    for (game in readGames(matrix)) {
        try {
            recordGame(game, decks, out, frames)
        } catch (error: Exception) {
            if (!KEEP_GOING) throw error
            // A wide matrix draws decks and puzzles the JVM itself may not finish or start (an illegal deck, a
            // stall). Such a game says nothing about the module: leave it out of the replay and name it.
            runCatching { BrowserRuntime.close() }
            val reason = (error.message ?: error.toString()).lines().first()
            println("jvm ${game.name}: SKIPPED: $reason")
            skipped.add(game to reason)
        }
    }
    if (skipped.isNotEmpty()) {
        val names = skipped.map { it.first.name }.toSet()
        matrix.writeText(matrix.readLines().filter { it.substringBefore('\t') !in names }.joinToString("\n") + "\n")
        File(out, "skipped.tsv").writeText(skipped.joinToString("") { (game, reason) -> "${game.name}\t$reason\n" })
        println("jvm: ${skipped.size} games skipped, listed in skipped.tsv")
    }
    val started = System.currentTimeMillis()
    val puzzles = readGames(matrix).filter { it.gameType == "puzzle" }.map { File(decks, it.deck1).readText() }
    File(out, "limited.txt").writeText(limited(catalogVersion, puzzles))
    println("jvm limited: ${System.currentTimeMillis() - started} ms")
    // After the games: the canary loads every card to fold their names.
    File(out, "canary.txt").writeText(SemanticsCanary.report())
    File(out, "monitor.txt").writeText(MonitorCanary.report())
}

/**
 * Set by `-PwasmParityKeepGoing=true` for a wide matrix: a game the JVM cannot start or finish is skipped and
 * listed in `skipped.tsv` instead of failing the recording. A JVM game with no new frame for [START_WAIT_MS]
 * counts as one it cannot finish: a stall says nothing about the module, and the full [WAIT_MS] would cost each
 * one 10 minutes.
 */
private val KEEP_GOING = System.getProperty("wasmParity.keepGoing") == "true"

private fun recordGame(
    game: ParityGame,
    decks: File,
    out: File,
    frames: Frames,
) {
    val started = System.currentTimeMillis()
    frames.reset()
    val matchId = "parity-${game.name}"
    // A puzzle row names its .pzl file (relative to the decks directory) in the first deck column.
    val startOnly = game.gameType == PUZZLE_START
    val aiLimit = game.gameType == AI_LIMIT
    val watched = game.gameType == "ai-vs-ai" || aiLimit
    val friends = game.gameType == FRIENDS
    val puzzle = game.gameType == "puzzle" || game.gameType == LATE_AI || startOnly
    AITimeoutTracker.scaleClock(if (aiLimit) LOW_AI_LIMIT_CLOCK else 1)
    val response =
        BrowserRuntime.start(
            if (puzzle) "" else File(decks, game.deck1).readText(),
            if (puzzle) "" else File(decks, game.deck2).readText(),
            game.seed,
            matchId,
            if (startOnly || game.gameType == LATE_AI) {
                "puzzle"
            } else if (watched || friends) {
                "constructed"
            } else {
                game.gameType
            },
            if (puzzle) game.name else "",
            if (puzzle) File(decks, game.deck1).readText() else "",
            if (aiLimit) LOW_AI_LIMIT_SECONDS else AI_LIMIT_SECONDS,
            if (watched) {
                ""
            } else if (friends) {
                "1,2"
            } else {
                "1"
            },
        )
    check(response.isNotEmpty() && "deckRejected" !in response) { "${game.name}: start failed: $response" }
    val inputs = StringBuilder()

    fun send(
        bytes: ByteArray,
        seat: Int = 1,
    ) {
        val payload = Base64.getEncoder().encodeToString(bytes)
        inputs.append("${frames.bytes().size}\t$payload\t$seat\n")
        // `receive` answers the random stream position, and "" on failure.
        check(BrowserRuntime.receive(bytes, seat).isNotEmpty()) { "${game.name}: seat $seat receive failed" }
    }
    send(authenticate())
    send(connect(matchId, 1))
    if (friends) {
        send(authenticate(), 2)
        send(connect(matchId, 2), 2)
    }
    var outcome = "completed"
    val seat = if (watched) null else Seat(1)
    val guest = if (friends) Seat(2) else null
    var guestDecisions = 0
    var answers = 0
    var conceded = false
    // A puzzle start keeps the frames up to its first prompt for seat 1; later ones may race the close.
    var kept: Int? = null

    fun matchCompleted(hostFrames: List<ByteArray>) = completed(hostFrames) && (!friends || completed(frames.guestBytes()))

    while (true) {
        var reply: ClientToGREMessage? = null
        val ready = { list: List<ByteArray> ->
            (
                matchCompleted(list) ||
                    (aiLimit && frames.playedOnAfterAiTimeout(list.size)) ||
                    ((seat?.next(list) ?: guest?.next(frames.guestBytes()))?.also { reply = it } != null)
            ).also { if (it) kept = list.size }
        }
        val progressed =
            if (KEEP_GOING && !startOnly) {
                // A stall is START_WAIT_MS without a new frame, not a long AI-vs-AI game.
                val until = System.currentTimeMillis() + WAIT_MS
                var done = false
                while (!done && System.currentTimeMillis() < until) {
                    val seen = frames.size()
                    done = frames.await(START_WAIT_MS, ready)
                    if (!done && frames.size() == seen) break
                }
                done
            } else {
                frames.await(if (startOnly) START_WAIT_MS else WAIT_MS, ready)
            }
        if (!progressed) {
            outcome = "stalled after ${frames.size()} frames"
            break
        }
        if (startOnly || aiLimit || matchCompleted(frames.bytes())) break
        check(!conceded) { "${game.name}: received a further prompt after concession" }
        val answer = checkNotNull(reply)
        val answeringSeat = answer.systemSeatId
        if (answeringSeat == 2) guestDecisions++
        // A concession ends the game independently of the pending prompt. Copying
        // its respId would submit a wrong answer and cause the prompt to repeat.
        conceded = ++answers > MAX_ANSWERS || answer.type == ClientMessageType.ConcedeReq_097b
        val message =
            if (conceded) {
                ClientToGREMessage
                    .newBuilder()
                    .setSystemSeatId(answeringSeat)
                    .setType(ClientMessageType.ConcedeReq_097b)
                    .build()
            } else {
                answer
            }
        send(gre(message), answeringSeat)
    }
    BrowserRuntime.close()
    val atLimit = frames.aiTimeouts().any { Json.parseToJsonElement(it).jsonObject["seconds"] == JsonPrimitive(LOW_AI_LIMIT_SECONDS) }
    if (aiLimit && !atLimit) outcome = "no ai-timeout at a $LOW_AI_LIMIT_SECONDS s limit ${frames.aiTimeouts()}"
    if (aiLimit) File(out, "${game.name}.timeouts").writeText(frames.aiTimeouts().joinToString("") { "$it\n" })
    val recorded = frames.encoded().let { if (startOnly) it.take(kept ?: it.size) else it }
    File(out, "${game.name}.frames").writeText(recorded.joinToString("\n"))
    if (friends) {
        check(guestDecisions > 0) { "${game.name}: guest made no decisions" }
        File(out, "${game.name}.guest.frames").writeText(frames.guestBytes().joinToString("\n") { Base64.getEncoder().encodeToString(it) })
    }
    File(out, "${game.name}.inputs").writeText(inputs.toString())
    println("jvm ${game.name}: $outcome, ${recorded.size} frames, ${System.currentTimeMillis() - started} ms")
    File(out, "${game.name}.outcome").writeText("$outcome\n")
    check(outcome == "completed") { "${game.name}: $outcome" }
    if (!startOnly && DRAWN in game.name) {
        check(drawn(frames.bytes()) && (!friends || drawn(frames.guestBytes()))) { "${game.name}: did not end as a draw" }
    }
}

// Must match wasm-parity.ts: each puzzle's validation, one sealed pool and one whole draft, picking each pack's first card.
private const val LIMITED_SET = "FDN"
private const val SEALED_SEED = 7L
private const val DRAFT_SEED = 11L

/** Every answer of the limited exports, one per line, as the product asks for them. */
private fun limited(
    catalogVersion: String,
    puzzles: List<String>,
): String {
    val out = StringBuilder()
    for (text in puzzles) out.append(BrowserRuntime.validatePuzzle(text)).append('\n')
    out.append(BrowserRuntime.sealed("""{"set":"$LIMITED_SET","seed":$SEALED_SEED,"catalogVersion":"$catalogVersion"}""")).append('\n')
    val picks = mutableListOf<String>()

    fun request() =
        buildJsonObject {
            put("set", LIMITED_SET)
            put("seed", DRAFT_SEED)
            put("picks", JsonArray(picks.map(::JsonPrimitive)))
            put("catalogVersion", catalogVersion)
        }.toString()
    while (true) {
        val answer = BrowserRuntime.draft(request())
        out.append(answer).append('\n')
        val state = Json.parseToJsonElement(answer).jsonObject
        check(state.containsKey("pack")) { "draft failed: $answer" }
        if (state.getValue("complete").jsonPrimitive.content == "true") break
        picks += state.getValue("pack").jsonArray.first().jsonPrimitive.content
    }
    out.append(BrowserRuntime.draftComplete(request())).append('\n')
    return out.toString()
}

/** Installs the release catalog the way the worker does: archive, identity index and card names. */
private fun initialize(
    catalog: File,
    root: File,
): String {
    val manifest = Json.parseToJsonElement(File(catalog, "manifest.json").readText()).jsonObject

    fun entry(key: String) = manifest.getValue(key).jsonObject

    fun file(key: String): String {
        val name = entry(key).getValue("file").jsonPrimitive.content
        val source = File(catalog, name)
        if (!name.endsWith(".gz")) return source.absolutePath
        val target = File(root, name.removeSuffix(".gz")).also { it.parentFile.mkdirs() }
        GZIPInputStream(source.inputStream()).use { input -> target.outputStream().use { input.copyTo(it) } }
        return target.absolutePath
    }
    val sha = entry("archive").getValue("sha256").jsonPrimitive.content
    val version =
        BrowserRuntime.initialize(
            file("archive"),
            File(root, "files").absolutePath,
            file("index"),
            sha,
            true,
            file("cardNames"),
        )
    check(version.isNotEmpty()) { "catalog initialization failed" }
    return version
}

private fun completed(frames: List<ByteArray>): Boolean {
    val last = frames.lastOrNull() ?: return false
    val message = MatchServiceToClientMessage.parseFrom(last)
    return message.hasMatchGameRoomStateChangedEvent() &&
        message.matchGameRoomStateChangedEvent.gameRoomInfo.stateType == MatchGameRoomStateType.MatchCompleted
}

/** Whether the closing message reports a draw at every scope. */
private fun drawn(frames: List<ByteArray>): Boolean {
    val room = MatchServiceToClientMessage.parseFrom(frames.last()).matchGameRoomStateChangedEvent.gameRoomInfo
    val results = room.finalMatchResult.resultListList
    return results.isNotEmpty() && results.all { it.result == ResultType.Draw_a544 }
}

/** The client's authenticate message, as `client/src/engine/wire/gre-bootstrap.ts` builds it. */
private fun authenticate(): ByteArray =
    ClientToMatchServiceMessage
        .newBuilder()
        .setRequestId(1)
        .setClientToMatchServiceMessageType(ClientToMatchServiceMessageType.AuthenticateRequest_f487)
        .setPayload(
            AuthenticateRequest
                .newBuilder()
                .setClientId("forge-web-gre-1")
                .setPlayerName("Web Player")
                .build()
                .toByteString(),
        ).build()
        .toByteArray()

private fun connect(
    matchId: String,
    seat: Int,
): ByteArray =
    ClientToMatchServiceMessage
        .newBuilder()
        .setRequestId(1)
        .setClientToMatchServiceMessageType(ClientToMatchServiceMessageType.ClientToMatchDoorConnectRequest_f487)
        .setPayload(
            ClientToMatchDoorConnectRequest
                .newBuilder()
                .setMatchId(matchId)
                .setClientToGreMessageBytes(
                    ClientToGREMessage
                        .newBuilder()
                        .setSystemSeatId(seat)
                        .setType(ClientMessageType.ConnectReq_097b)
                        .build()
                        .toByteString(),
                ).build()
                .toByteString(),
        ).build()
        .toByteArray()

private fun gre(message: ClientToGREMessage): ByteArray =
    ClientToMatchServiceMessage
        .newBuilder()
        .setRequestId(1)
        .setClientToMatchServiceMessageType(ClientToMatchServiceMessageType.ClientToGremessage)
        .setPayload(message.toByteString())
        .build()
        .toByteArray()

/** Frames as the runtime emits them, with a monitor the recorder waits on. */
private class Frames {
    private val lock = Object()
    private val encoded = ArrayList<String>()
    private val bytes = ArrayList<ByteArray>()
    private val guest = ArrayList<ByteArray>()

    private val timeouts = ArrayList<String>()
    private var firstTimeoutAt: Int? = null

    fun reset() =
        synchronized(lock) {
            encoded.clear()
            bytes.clear()
            guest.clear()
            timeouts.clear()
            firstTimeoutAt = null
        }

    fun aiTimeout(data: String) =
        synchronized(lock) {
            timeouts.add(data)
            if (firstTimeoutAt == null) firstTimeoutAt = encoded.size
            lock.notifyAll()
        }

    fun aiTimeouts(): List<String> = synchronized(lock) { ArrayList(timeouts) }

    /** Called under the lock, from [await]. */
    fun playedOnAfterAiTimeout(size: Int): Boolean = firstTimeoutAt?.let { size >= it + FRAMES_AFTER_AI_TIMEOUT } == true

    fun add(
        seat: Int,
        frame: ByteArray,
    ) = synchronized(lock) {
        if (seat == 2) {
            guest.add(frame)
        } else {
            encoded.add(Base64.getEncoder().encodeToString(frame))
            bytes.add(frame)
        }
        lock.notifyAll()
    }

    fun size(): Int = synchronized(lock) { encoded.size + guest.size }

    fun guestBytes(): List<ByteArray> = synchronized(lock) { ArrayList(guest) }

    fun encoded(): List<String> = synchronized(lock) { ArrayList(encoded) }

    fun bytes(): List<ByteArray> = synchronized(lock) { ArrayList(bytes) }

    fun await(
        ms: Long,
        ready: (List<ByteArray>) -> Boolean,
    ): Boolean {
        val deadline = System.currentTimeMillis() + ms
        synchronized(lock) {
            while (!ready(bytes)) {
                val left = deadline - System.currentTimeMillis()
                if (left <= 0) return false
                lock.wait(left)
            }
            return true
        }
    }
}

/**
 * Compares two recordings: the JVM's and the module's, or two JVM recordings (the control). With [verdicts], also
 * writes one line per game: its name and `identical`, `bytes` (same up to annotation order and ids),
 * `differs <frame>` or `failed <outcome>`, and one each for `canary`, `monitor` and `limited` (`identical` or
 * `differs`), which the wide run (browser-engine/tools/wasm-parity-wide.ts) reads.
 */
private fun compare(
    jvm: File,
    wasm: File,
    verdicts: File? = null,
): Boolean {
    var same = true
    val verdict = StringBuilder()
    val jvmCanary = File(jvm, "canary.txt").readText()
    val wasmCanary = File(wasm, "canary.txt").readText()
    if (jvmCanary == wasmCanary) {
        val folds = jvmCanary.lines().count { it.startsWith("fold ") }
        println("canary: identical, ${jvmCanary.lines().count { it.isNotBlank() }} lines ($folds folded card names)")
        verdict.append("canary\tidentical\n")
    } else {
        same = false
        verdict.append("canary\tdiffers\n")
        println("canary: differs\n--- jvm\n$jvmCanary--- wasm\n$wasmCanary")
    }
    val jvmMonitor = File(jvm, "monitor.txt").readText()
    val wasmMonitor = File(wasm, "monitor.txt").takeIf { it.exists() }?.readText() ?: ""
    if (jvmMonitor == wasmMonitor) {
        println("monitor: identical\n${jvmMonitor.trimEnd()}")
        verdict.append("monitor\tidentical\n")
    } else {
        same = false
        verdict.append("monitor\tdiffers\n")
        println("monitor: differs\n--- jvm\n$jvmMonitor--- wasm\n$wasmMonitor")
    }
    val jvmLimited = File(jvm, "limited.txt").readText()
    val wasmLimited = File(wasm, "limited.txt").takeIf { it.exists() }?.readText() ?: ""
    if (jvmLimited == wasmLimited) {
        println("limited: identical, ${jvmLimited.lines().count { it.isNotBlank() }} answers (puzzle validations, sealed pool, draft)")
        verdict.append("limited\tidentical\n")
    } else {
        same = false
        verdict.append("limited\tdiffers\n")
        val first = jvmLimited.lines().zip(wasmLimited.lines()).indexOfFirst { (a, b) -> a != b }
        println(
            "limited: DIFFERS at answer ${first + 1}\n--- jvm\n${jvmLimited.lines().getOrNull(
                first,
            )}\n--- wasm\n${wasmLimited.lines().getOrNull(first)}",
        )
    }
    for (game in readGames(File(jvm, "games.tsv"))) {
        val outcome = File(wasm, "${game.name}.outcome").takeIf { it.exists() }?.readText()?.trim() ?: "not played"
        if (outcome != "completed") {
            same = false
            println("${game.name}: FAILED in Wasm: $outcome")
            verdict.append("${game.name}\tfailed $outcome\n")
            continue
        }
        if (game.gameType == AI_LIMIT) {
            val jvmTimeouts = File(jvm, "${game.name}.timeouts").readLines().filter { it.isNotBlank() }
            val wasmTimeouts = File(wasm, "${game.name}.timeouts").readLines().filter { it.isNotBlank() }
            println(
                "${game.name}: cut off at $LOW_AI_LIMIT_SECONDS s and played on, ${jvmTimeouts.size} ai-timeout (jvm, first " +
                    "${jvmTimeouts.first()}) / ${wasmTimeouts.size} (wasm, first ${wasmTimeouts.first()})",
            )
            verdict.append("${game.name}\tidentical\n")
            continue
        }
        if (game.gameType == FRIENDS) {
            val leftGuest = frames(File(jvm, "${game.name}.guest.frames"))
            val rightGuest = frames(File(wasm, "${game.name}.guest.frames"))
            if (leftGuest.size != rightGuest.size || leftGuest.indices.any { !leftGuest[it].contentEquals(rightGuest[it]) }) {
                same = false
                verdict.append("${game.name}\tdiffers guest\n")
                println("${game.name}: DIFFERS in guest stream (${leftGuest.size} JVM frames, ${rightGuest.size} Wasm frames)")
                continue
            }
            println("${game.name}: identical guest stream, ${leftGuest.size} frames")
        }
        val left = frames(File(jvm, "${game.name}.frames"))
        val right = frames(File(wasm, "${game.name}.frames"))
        if (left.size == right.size && left.indices.all { left[it].contentEquals(right[it]) }) {
            println("${game.name}: identical, ${left.size} frames")
            verdict.append("${game.name}\tidentical\n")
            continue
        }
        val l = Normalizer()
        val r = Normalizer()
        var first: Int? = null
        var jvmLines = listOf("<end>")
        var wasmLines = listOf("<end>")
        for (index in 0 until maxOf(left.size, right.size)) {
            // Normalizer is stateful: each frame goes through it once, in order.
            val a = l.frame(left.getOrNull(index))
            val b = r.frame(right.getOrNull(index))
            if (a != b) {
                first = index
                a?.let { jvmLines = render(it.first, l.lastDeletions).lines() }
                b?.let { wasmLines = render(it.first, r.lastDeletions).lines() }
                break
            }
        }
        same = false
        if (first == null) {
            // The gate's contract is byte parity; this only says where the difference lies.
            println("${game.name}: DIFFERS in bytes, identical up to annotation order and ids, ${left.size} frames")
            verdict.append("${game.name}\tbytes\n")
            continue
        }
        verdict.append("${game.name}\tdiffers $first\n")
        println("${game.name}: DIFFERS at frame $first of ${left.size} (jvm) / ${right.size} (wasm), normalized")
        val line = (0 until maxOf(jvmLines.size, wasmLines.size)).firstOrNull { jvmLines.getOrNull(it) != wasmLines.getOrNull(it) } ?: 0
        val window = maxOf(0, line - 10) until line + 10
        println("--- jvm, from line ${window.first + 1}\n${window.mapNotNull(jvmLines::getOrNull).joinToString("\n")}")
        println("--- wasm, from line ${window.first + 1}\n${window.mapNotNull(wasmLines::getOrNull).joinToString("\n")}")
    }
    verdicts?.writeText(verdict.toString())
    println(if (same) "wasm parity: PASS" else "wasm parity: FAIL")
    return same
}

private fun frames(file: File): List<ByteArray> = file.readLines().filter { it.isNotEmpty() }.map { Base64.getDecoder().decode(it) }

/**
 * Leyline's catalog-parity normalization (`CatalogParityTool` on Leyline's engine harness), and nothing wider:
 * annotations in each game-state message sorted and without ids, and deleted persistent annotations named by
 * their content. Forge fires some simultaneous events in hash order, which changes between JVM runs of the
 * same game. The gate's verdict is byte parity: this normalization only finds and prints the first frame that
 * differs in more than annotation order and ids. It never makes a game pass.
 */
private class Normalizer {
    private val persistent = HashMap<Int, String>()
    private val readable = HashMap<Int, String>()

    /** The last frame's deleted persistent annotations, readable, for the printout only. */
    var lastDeletions: List<List<String>> = emptyList()
        private set

    fun frame(frame: ByteArray?): Pair<MatchServiceToClientMessage, List<List<String>>>? {
        if (frame == null) return null
        val message = MatchServiceToClientMessage.parseFrom(frame).toBuilder()
        val deletions = ArrayList<List<String>>()
        val shown = ArrayList<List<String>>()
        for (gre in message.greToClientEventBuilder.greToClientMessagesBuilderList) {
            if (!gre.hasGameStateMessage()) continue
            val state = gre.gameStateMessageBuilder
            deletions.add(state.diffDeletedPersistentAnnotationIdsList.map { persistent[it] ?: "unknown $it" }.sorted())
            shown.add(state.diffDeletedPersistentAnnotationIdsList.map { readable[it] ?: "unknown $it" }.sorted())
            state.persistentAnnotationsList.forEach {
                persistent[it.id] = key(it)
                readable[it.id] = it.toBuilder().clearId().build().toString().replace(Regex("\\s+"), " ").trim()
            }
            val annotations = canonical(state.annotationsList)
            val kept = canonical(state.persistentAnnotationsList)
            state.clearAnnotations().addAllAnnotations(annotations)
            state.clearPersistentAnnotations().addAllPersistentAnnotations(kept)
            state.clearDiffDeletedPersistentAnnotationIds()
        }
        lastDeletions = shown
        return message.build() to deletions
    }

    private fun canonical(annotations: List<AnnotationInfo>): List<AnnotationInfo> =
        annotations
            .map {
                it
                    .toBuilder()
                    .clearId()
                    .clearAffectedIds()
                    .addAllAffectedIds(it.affectedIdsList.sorted())
                    .build()
            }.sortedBy(::key)

    private fun key(annotation: AnnotationInfo): String =
        annotation
            .toBuilder()
            .clearId()
            .clearAffectedIds()
            .addAllAffectedIds(annotation.affectedIdsList.sorted())
            .build()
            .toByteString()
            .toStringUtf8()
}

/** A normalized frame as text: its messages, then the deleted persistent annotations named by content. */
private fun render(
    message: MatchServiceToClientMessage,
    deletions: List<List<String>>,
): String = describe(message) + deletions.joinToString("") { "\ndeleted persistent annotations: $it" }

private fun describe(message: MatchServiceToClientMessage): String {
    val gre = message.greToClientEvent.greToClientMessagesList
    val text = if (gre.isEmpty()) message.toString() else gre.joinToString("\n", transform = GREToClientMessage::toString)
    return text
}
