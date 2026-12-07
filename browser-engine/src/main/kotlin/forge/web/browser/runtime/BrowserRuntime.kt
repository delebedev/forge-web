package forge.web.browser.runtime

import forge.StaticData
import forge.util.AITimeoutTracker
import forge.web.browser.cards.BrowserDecks
import forge.web.browser.limited.BrowserLimited
import forge.web.browser.limited.DraftRequest
import forge.web.browser.limited.SealedRequest
import kotlinx.serialization.decodeFromString
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import leyline.config.CostChoicePresentation
import leyline.config.EngineSettings
import leyline.config.PuzzleDefinition
import leyline.config.RuntimeMatchConfig
import leyline.domain.deck.DeckSource
import leyline.domain.service.MatchCoordinator
import leyline.game.data.ForgeCardRepository
import leyline.match.InProcessMatchRuntime
import leyline.match.MatchRuntimeHandle
import leyline.match.MatchRuntimeLaunch
import java.io.File
import java.util.Base64
import java.util.concurrent.TimeUnit
import java.util.zip.ZipInputStream

/** Browser host for matches owned by the local JVM. */
object BrowserRuntime {
    private val json = Json { encodeDefaults = true }
    private var cards: ForgeCardRepository? = null

    @Volatile private var handle: MatchRuntimeHandle? = null
    private var matchSerial = 0
    private var root = File("/files/browser-engine")

    @Volatile
    private var replaying = false

    /** Whether the current match was started with its own AI limit; only such a match reports expiries. */
    @Volatile private var reportAiTimeouts = false

    init {
        // Forge reports each AI decision its limit cut off; the worker forwards it with the match it belongs to.
        AITimeoutTracker.setExpiryListener { _, _, decision, _, timeoutNanos ->
            if (reportAiTimeouts) emit("ai-timeout", aiTimeout(decision, timeoutNanos))
        }
    }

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
    ) {
        try {
            BrowserCallbacks.emit(event, data)
        } catch (_: LinkageError) {
            // UnsatisfiedLinkError on hosts without the browser natives. The Wasm class library has only its superclass.
            println("$event $data")
        }
    }

    private inline fun guarded(block: () -> String): String =
        try {
            block()
        } catch (error: Throwable) {
            emit("error", error.stackTraceToString())
            ""
        }

    @JvmStatic
    fun initialize(
        archive: String,
        destination: String,
    ): String =
        guarded {
            initializeCatalog(archive, destination, null, "", false)
        }

    @JvmStatic
    fun initializeIndexed(
        archive: String,
        destination: String,
        index: String,
        resourceSha256: String,
        lazy: Boolean,
    ): String =
        guarded {
            initializeCatalog(archive, destination, index, resourceSha256, lazy)
        }

    @JvmStatic
    fun initializeWithCardNames(
        archive: String,
        destination: String,
        index: String,
        resourceSha256: String,
        lazy: Boolean,
        cardNames: String,
    ): String =
        guarded {
            initializeCatalog(archive, destination, index, resourceSha256, lazy, cardNames)
        }

    private fun initializeCatalog(
        archive: String,
        destination: String,
        index: String?,
        resourceSha256: String,
        lazy: Boolean,
        cardNames: String? = null,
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
                    target.parent.toFile().mkdirs()
                    target.toFile().outputStream().buffered().use { zip.copyTo(it) }
                    files++
                }
            }
        }
        if (cardNames != null) {
            File(cardNames).copyTo(File(root, "res/cardsfolder/cardsfolder.index"), overwrite = true)
        }
        emit("resources-installed", files.toString())
        System.setProperty("leyline.res.dir", File(root, "res").absolutePath)
        CatalogLoad.load(lazy)
        emit("card-database-ready", StaticData.instance().commonCards.uniqueCards.size.toString())
        cards = if (index == null) ForgeCardRepository.open() else ForgeCardRepository.open(File(index).toPath(), resourceSha256)
        emit("catalog-ready", cards!!.findAllGrpIds().size.toString())
        BrowserDiagnostics.arm()
        return cards!!.catalogVersion
    }

    @JvmStatic
    fun start(
        deck1: String,
        deck2: String,
        seed: Int,
        matchId: String,
        gameType: String,
        puzzleId: String,
        puzzleText: String,
    ): String = startWithAiLimit(deck1, deck2, seed, matchId, gameType, puzzleId, puzzleText, 0)

    /**
     * As [start], with the AI's time limit per decision in seconds; 0 keeps Forge's default.
     * A separate name, because CheerpJ's library mode does not choose between overloads.
     */
    @JvmStatic
    fun startWithAiLimit(
        deck1: String,
        deck2: String,
        seed: Int,
        matchId: String,
        gameType: String,
        puzzleId: String,
        puzzleText: String,
        aiTimeoutSeconds: Int,
    ): String =
        guarded {
            require(aiTimeoutSeconds >= 0) { "AI time limit must not be negative" }
            check(handle == null) { "A match is already running" }
            val variant = gameType.trim().lowercase()
            require(
                variant == "constructed" || variant == "commander" || variant == "puzzle" || variant == AI_VS_AI,
            ) { "Unsupported browser game type: $gameType" }
            val commander = variant == "commander"
            if (variant == "puzzle") {
                require(puzzleId.matches(Regex("[a-z0-9]+(?:-[a-z0-9]+)*")) && puzzleText.isNotBlank()) { "Puzzle definition is required" }
            } else {
                require(puzzleId.isEmpty() && puzzleText.isEmpty()) { "Deck matches cannot include a puzzle" }
                // An unplayable deck is a launch result, not an engine failure: no match is created.
                BrowserDecks.rejection(listOf(deck1, deck2), commander)?.let { rejected ->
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
                        spectatorMode = false,
                        promptFailsafeMs = null,
                        dieRollWinner = 1,
                        costChoicePresentation = CostChoicePresentation.ForgeText,
                        aiTimeoutSeconds = aiTimeoutSeconds.takeIf { it > 0 },
                    ),
                    MatchCoordinator.NOOP,
                    checkNotNull(cards) { "Initialize the catalog first" },
                    File(root, "puzzles"),
                )
            val config = runtimeConfig(stableMatchId, deck1, deck2, variant, puzzleId, puzzleText)
            val launched =
                runtime.launch(
                    MatchRuntimeLaunch(
                        config,
                        onFrame = { frame ->
                            if (replaying) {
                                emit("replay-step", "")
                            } else {
                                emit("frame", json.encodeToString(listOf(config.matchId, Base64.getEncoder().encodeToString(frame))))
                            }
                        },
                        onClosed = { emit("closed", config.matchId) },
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

    @kotlinx.serialization.Serializable
    internal data class StartRejected(val deckRejected: BrowserDecks.Rejection)

    internal fun runtimeConfig(
        matchId: String,
        deck1: String,
        deck2: String,
        gameType: String,
        puzzleId: String = "",
        puzzleText: String = "",
    ) = RuntimeMatchConfig(
        matchId = matchId,
        seat1 = deck1.takeIf { gameType != "puzzle" }?.let(DeckSource::ForgeText),
        seat2 = deck2.takeIf { gameType != "puzzle" }?.let(DeckSource::ForgeText),
        gameVariant = gameType.takeIf { it == "commander" },
        puzzleDefinition = puzzleId.takeIf { gameType == "puzzle" }?.let { PuzzleDefinition(it, puzzleText) },
        spectatorMode = gameType == AI_VS_AI,
    )

    /**
     * Both seats are played by the AI and the connected client only watches. The product does not offer it;
     * the Wasm module's Node harness and parity gate use it to play whole games without a scripted player.
     */
    private const val AI_VS_AI = "ai-vs-ai"

    @JvmStatic
    fun receive(payload: String): String =
        guarded {
            BrowserDiagnostics.receive { checkNotNull(handle).receive(Base64.getDecoder().decode(payload)) }
            "ok"
        }

    /** Yield to the browser runtime without transporting intermediate updates. */
    @JvmStatic
    fun receiveSilently(payload: String): String =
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
    fun metadata(ids: String): String = guarded { checkNotNull(cards).metadata(ids) }

    @JvmStatic
    fun decklist(
        text: String,
        gameType: String,
        import: Boolean,
    ): String =
        guarded {
            json.encodeToString(BrowserDecks.check(checkNotNull(cards), text, gameType.ifEmpty { null }, import))
        }

    @JvmStatic
    fun validatePuzzle(text: String): String =
        guarded {
            check(handle == null) { "Close the current game before validating a puzzle" }
            json.encodeToString(leyline.game.generator.PuzzleValidation(checkNotNull(cards)).validate(PuzzleDefinition("candidate", text)))
        }

    /** Replays `{set, seed, picks, catalogVersion}` and returns the next pack, or `complete`. */
    @JvmStatic
    fun draft(request: String): String =
        guarded {
            val draft = json.decodeFromString<DraftRequest>(request).also { requireCatalog(it.catalogVersion) }
            json.encodeToString(BrowserLimited.draft(draft.set, draft.seed, draft.picks))
        }

    /** Replays a finished draft and returns the player's pool and the seven bot decks. */
    @JvmStatic
    fun draftComplete(request: String): String =
        guarded {
            val draft = json.decodeFromString<DraftRequest>(request).also { requireCatalog(it.catalogVersion) }
            json.encodeToString(BrowserLimited.complete(draft.set, draft.seed, draft.picks))
        }

    @JvmStatic
    fun sealed(request: String): String =
        guarded {
            val sealed = json.decodeFromString<SealedRequest>(request).also { requireCatalog(it.catalogVersion) }
            json.encodeToString(BrowserLimited.sealed(sealed.set, sealed.seed))
        }

    private fun requireCatalog(version: String) =
        require(version == repository().catalogVersion) { "The card catalog changed since this pool was generated" }

    @JvmStatic
    fun advice(): String = guarded { json.encodeToString(checkNotNull(handle).copilotProposal()) }

    @JvmStatic
    fun close(): String =
        guarded {
            handle?.close()
            handle = null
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
