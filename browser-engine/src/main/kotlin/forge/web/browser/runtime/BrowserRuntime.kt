package forge.web.browser.runtime

import forge.StaticData
import forge.util.AITimeoutTracker
import forge.util.MyRandom
import forge.web.browser.cards.BrowserDecks
import forge.web.browser.cards.PrintingCatalog
import forge.web.browser.cards.PrintingLookup
import forge.web.browser.limited.BrowserLimited
import forge.web.browser.limited.DraftPod
import forge.web.browser.limited.DraftRequest
import forge.web.browser.limited.PodRequest
import forge.web.browser.limited.SealedRequest
import kotlinx.serialization.decodeFromString
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import leyline.ContainedFault
import leyline.FaultContainment
import leyline.config.ARCHENEMY_COMMANDER
import leyline.config.CostChoicePresentation
import leyline.config.EngineSettings
import leyline.config.PuzzleDefinition
import leyline.config.RuntimeMatchConfig
import leyline.config.TEAM_COMMANDER
import leyline.domain.service.MatchCoordinator
import leyline.game.data.ForgeCardRepository
import leyline.match.InProcessMatchRuntime
import leyline.match.MatchRuntimeHandle
import leyline.match.MatchRuntimeLaunch
import java.io.File
import java.io.InputStream
import java.io.RandomAccessFile
import java.util.concurrent.TimeUnit
import java.util.zip.ZipInputStream

/** Browser host for matches owned by the local JVM. */
object BrowserRuntime {
    private val json = Json { encodeDefaults = true }
    private var cards: ForgeCardRepository? = null
    private var printings: PrintingCatalog? = null

    @JvmStatic
    fun setPrintingLookup(lookup: PrintingLookup) {
        printings = PrintingCatalog(lookup)
    }

    @Volatile private var handle: MatchRuntimeHandle? = null
    private var matchSerial = 0
    private var root = File("/files/browser-engine")

    @Volatile
    private var replaying = false
    private var position: () -> Long = { -1L }

    /** Whether the current match was started with its own AI limit; only such a match reports expiries. */
    @Volatile private var reportAiTimeouts = false

    init {
        // Forge reports each AI decision its limit cut off; the worker forwards it with the match it belongs to.
        AITimeoutTracker.setExpiryListener { _, _, decision, _, timeoutNanos ->
            if (reportAiTimeouts) emit("ai-timeout", aiTimeout(decision, timeoutNanos))
        }
        // A card whose action listing Leyline contained; the page reports it, since its console reaches no one.
        FaultContainment.reporter = { emit("contained-fault", containedFault(it)) }
    }

    internal fun containedFault(fault: ContainedFault): String =
        buildJsonObject {
            put("card", fault.card)
            put("listing", fault.listing)
            put("exceptionClass", fault.exceptionClass)
            put("message", fault.message)
        }.toString()

    internal fun aiTimeout(
        decision: AITimeoutTracker.Decision,
        timeoutNanos: Long,
    ): String =
        buildJsonObject {
            put("decision", decision.name.lowercase())
            put("seconds", TimeUnit.NANOSECONDS.toSeconds(timeoutNanos))
        }.toString()

    internal fun receiveDiagnostic() = handle?.receiveDiagnostic

    internal fun repository(): ForgeCardRepository = checkNotNull(cards)

    private fun emit(
        event: String,
        data: String,
    ) = BrowserCallbacks.emit(event, data)

    private inline fun guarded(
        errorEvent: String = "error",
        block: () -> String,
    ): String =
        try {
            block()
        } catch (error: Throwable) {
            emit(errorEvent, error.stackTraceToString())
            ""
        }

    /**
     * Installs the catalog archive into [destination] and opens the card repository. [index] is the identity index
     * checked against [resourceSha256] and [cardNames] the card-name index; an empty path builds the one without it.
     */
    @JvmStatic
    fun initialize(
        archive: String,
        destination: String,
        index: String = "",
        resourceSha256: String = "",
        lazy: Boolean = false,
        cardNames: String = "",
    ): String =
        guarded {
            initializeCatalog(archive, destination, index, resourceSha256, lazy, cardNames)
        }

    private fun initializeCatalog(
        archive: String,
        destination: String,
        index: String,
        resourceSha256: String,
        lazy: Boolean,
        cardNames: String,
    ): String {
        root = File(destination)
        val base = root.toPath().toAbsolutePath().normalize()
        root.mkdirs()
        var files = 0
        ZipInputStream(File(archive).inputStream().buffered()).use { zip ->
            while (true) {
                val entry = zip.nextEntry ?: break
                val target = base.resolve(entry.name).normalize()
                require(target.startsWith(base)) { "Archive entry escapes resource root" }
                if (entry.isDirectory) {
                    target.toFile().mkdirs()
                } else {
                    writeFile(target.toFile(), entry.size, zip)
                    files++
                }
            }
        }
        if (cardNames.isNotEmpty()) {
            File(cardNames).copyTo(File(root, "res/cardsfolder/cardsfolder.index"), overwrite = true)
        }
        emit("resources-installed", files.toString())
        System.setProperty("leyline.res.dir", File(root, "res").absolutePath)
        CatalogLoad.load(lazy)
        emit("card-database-ready", StaticData.instance().commonCards.uniqueCards.size.toString())
        cards = if (index.isEmpty()) ForgeCardRepository.open() else ForgeCardRepository.open(File(index).toPath(), resourceSha256)
        emit("catalog-ready", cards!!.findAllGrpIds().size.toString())
        return cards!!.catalogVersion
    }

    /**
     * Writes [input] to [target], creating its directory. TeaVM's in-memory file grows to 1.5 times the size a
     * write needs, so a file written in pieces ends up to half again its size; sized to two thirds of a known
     * [size] first, it ends at exactly [size]. On the JVM the early length is overwritten. TeaVM's
     * RandomAccessFile opens only an existing file, so the file is created first.
     */
    @JvmStatic
    fun writeFile(
        target: File,
        size: Long,
        input: InputStream,
    ) {
        target.parentFile?.mkdirs()
        target.outputStream().close()
        RandomAccessFile(target, "rw").use { file ->
            if (size > 0) {
                file.setLength((size * 2 + 2) / 3)
            }
            val buffer = ByteArray(65536)
            while (true) {
                val read = input.read(buffer)
                if (read < 0) break
                file.write(buffer, 0, read)
            }
            file.setLength(file.filePointer)
        }
    }

    /**
     * Launches a match; [aiTimeoutSeconds] is the AI's time limit per decision, 0 for Forge's default.
     *
     * The AI's limit is the one input a replay cannot take from the seed and the player's messages: a slower or faster
     * device would cut different decisions off. Every cut is reported as `ai-cut` with its number. A match that
     * replays a recorded one sets [replayAiCuts] and passes the recorded numbers as [aiCuts], comma-separated: until
     * [liveAiClock], the AI is cut exactly there and the clock is not read.
     *
     * [people] lists the seats people play, comma-separated and with seat 1 among them; AI plays the rest. Empty is
     * a game only the AI plays, which the connected client watches from seat 1, in the format [gameType] names.
     * [additionalDecksJson] holds the decks of seats 3 and 4.
     */
    @JvmStatic
    fun start(
        deck1: String,
        deck2: String,
        seed: Int,
        matchId: String,
        gameType: String,
        puzzleId: String,
        puzzleText: String,
        aiTimeoutSeconds: Int,
        people: String = "1",
        replayAiCuts: Boolean = false,
        aiCuts: String = "",
        additionalDecksJson: String = "[]",
    ): String =
        guarded {
            require(aiTimeoutSeconds >= 0) { "AI time limit must not be negative" }
            check(handle == null) { "A match is already running" }
            val recordCut = { ordinal: Long -> emit("ai-cut", ordinal.toString()) }
            if (!replayAiCuts) {
                AITimeoutTracker.journalCuts(recordCut)
            } else {
                AITimeoutTracker.replayCuts(recordCut, cutNumbers(aiCuts))
            }
            val variant = gameType.trim().lowercase()
            val commander = variant == "commander" || variant == TEAM_COMMANDER || variant == ARCHENEMY_COMMANDER
            require(variant == "constructed" || commander || variant == "draft" || variant == "puzzle") {
                "Unsupported browser game type: $gameType"
            }
            val draft = variant == "draft"
            val additionalDecks = json.decodeFromString<List<String>>(additionalDecksJson)
            require(additionalDecks.isEmpty() || commander) { "Tables of three or four play Commander" }
            val seats = people.split(',').filter { it.isNotBlank() }.map { it.trim().toInt() }.toSet()
            val guests = seats - 1
            require(guests.isEmpty() || variant != "puzzle") { "Puzzles cannot have guests" }
            if (draft) require(seats == setOf(1, 2)) { "Limited tables need two people" }
            if (variant == "puzzle") {
                require(puzzleId.matches(Regex("[a-z0-9]+(?:-[a-z0-9]+)*")) && puzzleText.isNotBlank()) { "Puzzle definition is required" }
            } else {
                require(puzzleId.isEmpty() && puzzleText.isEmpty()) { "Deck matches cannot include a puzzle" }
                // An unplayable deck is a launch result, not an engine failure: no match is created.
                BrowserDecks.rejection(listOf(deck1, deck2) + additionalDecks, commander, draft, cards)?.let { rejected ->
                    return@guarded json.encodeToString(StartRejected(rejected))
                }
            }
            val stableMatchId = matchId.trim().ifEmpty { "browser-$seed-${++matchSerial}" }
            reportAiTimeouts = aiTimeoutSeconds > 0
            val runtime =
                InProcessMatchRuntime(
                    EngineSettings(
                        seed = seed.toLong(),
                        aiSpeed = 0.0,
                        promptFailsafeMs = null,
                        dieRollWinner = 1.takeIf { guests.isEmpty() },
                        costChoicePresentation = CostChoicePresentation.ForgeText,
                        publishForgeCounters = true,
                        aiTimeoutSeconds = aiTimeoutSeconds.takeIf { it > 0 },
                    ),
                    MatchCoordinator.NOOP,
                    checkNotNull(cards) { "Initialize the catalog first" },
                    File(root, "puzzles"),
                )
            val config = runtimeConfig(stableMatchId, deck1, deck2, variant, puzzleId, puzzleText, seats, additionalDecks)
            // The match seeds its stream on its own thread once the handshake starts it; until then the last stream set
            // is an earlier match's. One match runs at a time, so the stream set after this is this one's.
            val earlier = MyRandom.lastSet()
            position = { MyRandom.lastSet().takeIf { it !== earlier }?.let { MyRandom.callCount(it) } ?: -1L }
            val launched =
                runtime.launch(
                    MatchRuntimeLaunch(
                        config,
                        onFrame = { frame ->
                            if (replaying) {
                                emit("replay-step", "")
                            } else {
                                BrowserCallbacks.frame(config.matchId, 1, frame)
                            }
                        },
                        onClosed = { emit("closed", config.matchId) },
                        onGuestFrame =
                            if (guests.isEmpty()) {
                                null
                            } else {
                                { seat, frame -> BrowserCallbacks.frame(config.matchId, seat, frame) }
                            },
                    ),
                )
            handle = launched
            emit("materialized-cards", StaticData.instance().commonCards.uniqueCards.size.toString())
            launched.result.whenComplete { result, error ->
                if (error != null) {
                    emit("match-error", json.encodeToString(listOf(config.matchId, error.stackTraceToString())))
                } else {
                    emit("result", result.toString())
                }
            }
            json.encodeToString(launched.response)
        }

    private fun cutNumbers(aiCuts: String): LongArray =
        aiCuts.split(',').filter { it.isNotBlank() }.map { it.trim().toLong() }.toLongArray()

    @kotlinx.serialization.Serializable
    internal data class StartRejected(val deckRejected: BrowserDecks.Rejection)

    internal fun runtimeConfig(
        matchId: String,
        deck1: String,
        deck2: String,
        gameType: String,
        puzzleId: String = "",
        puzzleText: String = "",
        people: Set<Int> = setOf(1),
        additionalDecks: List<String> = emptyList(),
    ) = RuntimeMatchConfig(
        matchId = matchId,
        seat1 = deck1.takeIf { gameType != "puzzle" }?.let { BrowserDecks.source(it, cards, printings) },
        seat2 = deck2.takeIf { gameType != "puzzle" }?.let { BrowserDecks.source(it, cards, printings) },
        additionalAiDecks = additionalDecks.map { BrowserDecks.source(it, cards, printings) },
        gameVariant = gameType.takeIf { it == "commander" || it == TEAM_COMMANDER || it == ARCHENEMY_COMMANDER || it == "draft" },
        puzzleDefinition = puzzleId.takeIf { gameType == "puzzle" }?.let { PuzzleDefinition(it, puzzleText) },
        people = people,
    )

    /** Advice draws from a stream of its own, seeded alike each time. */
    private const val ADVICE_SEED = 0L

    /**
     * Delivers a client message. Answers where the match's random stream stood when it arrived (-1 before the match
     * seeds it): a message that answers a request finds the match waiting for it, so that position is the same in a
     * replay that reached the same game.
     */
    @JvmStatic
    fun receive(
        payload: ByteArray,
        seat: Int = 1,
    ): String =
        guarded {
            val at = position()
            BrowserDiagnostics.receive { checkNotNull(handle).receive(seat, payload) }
            at.toString()
        }

    @JvmStatic
    fun detachSeat(seat: Int): String =
        guarded {
            checkNotNull(handle).detachSeat(seat)
            "ok"
        }

    /** Yield to the browser runtime without transporting intermediate updates. */
    @JvmStatic
    fun receiveSilently(payload: ByteArray): String =
        guarded {
            check(!replaying) { "Replay is already running" }
            replaying = true
            try {
                receive(payload)
            } finally {
                replaying = false
            }
        }

    @JvmStatic
    fun metadata(ids: String): String = guarded("metadata-error") { checkNotNull(cards).metadata(ids, printings) }

    @JvmStatic
    fun decklist(
        text: String,
        gameType: String,
        import: Boolean,
    ): String =
        guarded {
            json.encodeToString(BrowserDecks.check(checkNotNull(cards), text, gameType.ifEmpty { null }, import, printings))
        }

    @JvmStatic
    fun validatePuzzle(text: String): String =
        guarded {
            check(handle == null) { "Close the current game before validating a puzzle" }
            json.encodeToString(leyline.game.generator.PuzzleValidation(checkNotNull(cards)).validate(PuzzleDefinition("candidate", text)))
        }

    /** Replays `{set, seed, picks, catalogVersion, packSets?}` and returns the next pack, or `complete`. */
    @JvmStatic
    fun draft(request: String): String =
        guarded {
            val draft = json.decodeFromString<DraftRequest>(request).also { requireCatalog(it.catalogVersion) }
            json.encodeToString(BrowserLimited.draft(draft.set, draft.seed, draft.picks, draft.packSets))
        }

    /** Host only. Each person receives just their own view from this result. */
    @JvmStatic
    fun draftPod(request: String): String =
        guarded {
            val pod = json.decodeFromString<PodRequest>(request).also { requireCatalog(it.catalogVersion) }
            json.encodeToString(DraftPod.replay(pod))
        }

    /** Replays a finished draft and returns the player's pool and the seven bot decks. */
    @JvmStatic
    fun draftComplete(request: String): String =
        guarded {
            val draft = json.decodeFromString<DraftRequest>(request).also { requireCatalog(it.catalogVersion) }
            json.encodeToString(BrowserLimited.complete(draft.set, draft.seed, draft.picks, draft.packSets))
        }

    @JvmStatic
    fun sealed(request: String): String =
        guarded {
            val sealed = json.decodeFromString<SealedRequest>(request).also { requireCatalog(it.catalogVersion) }
            json.encodeToString(BrowserLimited.sealed(sealed.set, sealed.seed))
        }

    private fun requireCatalog(version: String) =
        require(version == repository().catalogVersion) { "The card catalog changed since this pool was generated" }

    /**
     * Advice runs the AI for the person in [seat] on the live game. It draws from its own random stream and outside the cut
     * journal, so asking for it leaves the match's random stream and AI cut numbers where a replay, which never
     * asks, finds them.
     */
    @JvmStatic
    fun advice(seat: Int = 1): String =
        guarded {
            // Only a thread that shares the match's stream can move it; restoring it then keeps it the last set.
            val stream = MyRandom.getRandom()
            val shared = stream === MyRandom.lastSet()
            if (shared) {
                MyRandom.setRandom(java.util.Random(ADVICE_SEED))
            }
            try {
                AITimeoutTracker.outsideJournal { json.encodeToString(checkNotNull(handle).copilotProposal(seat)) }
            } finally {
                if (shared) {
                    MyRandom.setRandom(stream)
                }
            }
        }

    /** Where the match's random stream stands, as [receive] answers it; for a replay that stops at a request. */
    @JvmStatic
    fun randomPosition(): String = guarded { position().toString() }

    /**
     * For a match restored from a copy of its engine: repeats the AI cuts recorded after the copy, as [start] does,
     * until [liveAiClock]. [aiCuts] may hold the match's earlier cuts too.
     */
    @JvmStatic
    fun replayAiCuts(aiCuts: String): String =
        guarded {
            AITimeoutTracker.replayCutsFromHere(cutNumbers(aiCuts))
            "ok"
        }

    /**
     * Ends a replay started with recorded `aiCuts`: from here the clock cuts the AI again, and each cut is reported.
     * `unrepeatable` when the replay reached an AI search whose clock the cuts do not record, so it may be another game.
     */
    @JvmStatic
    fun liveAiClock(): String =
        guarded {
            AITimeoutTracker.liveCuts()
            if (AITimeoutTracker.replayReadUnjournaledClock()) "unrepeatable" else "ok"
        }

    @JvmStatic
    fun close(): String =
        guarded {
            handle?.close()
            handle = null
            AITimeoutTracker.stopJournal()
            "closed"
        }

    /** The failure-time snapshot, read without waiting; the Wasm module serves it synchronously. */
    @JvmStatic
    fun failureDiagnostic(): String = BrowserDiagnostics.snapshot()

    /**
     * False where the host's JS engine owns the heap (the Wasm module), whose `Runtime` figures are constants.
     * Memory reports then carry null heap figures and the host measures memory itself.
     */
    @JvmField
    @Volatile
    var heapMeasurable = true

    @JvmStatic
    fun memory(): String {
        val loadedCards = StaticData.instance()?.commonCards?.uniqueCards?.size ?: 0
        if (!heapMeasurable) return "{\"heapUsed\":null,\"heapTotal\":null,\"heapMax\":null,\"loadedCards\":$loadedCards}"
        val runtime = Runtime.getRuntime()
        val heapUsed = runtime.totalMemory() - runtime.freeMemory()
        return "{\"heapUsed\":$heapUsed,\"heapTotal\":${runtime.totalMemory()}," +
            "\"heapMax\":${runtime.maxMemory()},\"loadedCards\":$loadedCards}"
    }
}
