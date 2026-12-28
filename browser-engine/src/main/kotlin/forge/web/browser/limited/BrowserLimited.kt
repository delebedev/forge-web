package forge.web.browser.limited

import forge.card.CardEdition
import forge.card.ColorSet
import forge.card.MagicColor
import forge.deck.DeckSection
import forge.gamemodes.limited.CardRanker
import forge.gamemodes.limited.LimitedPlayerAI
import forge.gamemodes.limited.SealedDeckBuilder
import forge.item.PaperCard
import forge.item.generation.UnOpenedProduct
import forge.localinstance.properties.ForgeConstants
import forge.model.FModel
import forge.util.MyRandom
import kotlinx.serialization.Serializable
import leyline.game.generator.HeadlessBoosterDraft
import java.io.File
import java.util.Random

@Serializable
data class DraftRequest(
    val set: String,
    val seed: Long,
    val picks: List<String> = emptyList(),
    val catalogVersion: String,
    val packSets: List<String>? = null,
)

@Serializable
data class DraftState(
    val packNumber: Int,
    val pickNumber: Int,
    val pack: List<String>,
    val pool: List<String>,
    val complete: Boolean,
    val recommendation: String?,
)

@Serializable
data class DraftResult(
    val pool: List<String>,
    val botDecks: List<List<String>>,
    val suggestedDeck: List<String>,
)

@Serializable
data class SealedRequest(val set: String, val seed: Long, val catalogVersion: String)

@Serializable
data class SealedPool(val pool: List<String>)

/**
 * Draft and sealed pools exchanged as card names. A draft holds no session: it is
 * rebuilt from its sets, seed and picks, so a recycled or reloaded worker resumes it.
 */
internal object BrowserLimited {
    private const val SEALED_PACKS = 6

    /** The pack to pick from next, numbered from zero; a complete draft reports its last pick. */
    fun draft(
        set: String,
        seed: Long,
        picks: List<String>,
        packSets: List<String>? = null,
    ): DraftState =
        replay(draftSets(set, packSets), seed, picks) { draft, lastPickRound, picksInRound ->
            val pack = draft.currentPackPaperCards()
            val complete = pack.isEmpty()
            val round = if (complete) lastPickRound else draft.round
            // A new round can open a different number of cards. Count picks in the actual round.
            val pick = if (round == lastPickRound) picksInRound else 0
            DraftState(
                packNumber = round - 1,
                pickNumber = pick - if (complete) 1 else 0,
                pack = pack.map { it.name },
                recommendation = recommend(pack, draft.localPlayerPool()),
                pool = picks,
                complete = complete,
            )
        }

    // Use the same pack ranking as the other seats, allowing a human to change colors mid-draft.
    private fun recommend(
        pack: List<PaperCard>,
        pool: List<PaperCard>,
    ): String? {
        if (pack.isEmpty()) return null
        val colors =
            MagicColor.WUBRG.map { color -> color to pool.count { it.rules.deckbuildingColors.hasAnyColor(color.toInt()) } }
                .filter { it.second > 0 }.sortedByDescending { it.second }.take(2)
        val chosen = ColorSet.fromMask(colors.sumOf { it.first.toInt() })
        return CardRanker.rankCardsInPack(pack, pool, chosen, colors.size < 2).first().name
    }

    // An all-artifact pool can have no colored mana costs. Forge still needs a nonzero
    // weight for basic lands, and any basic casts those spells.
    private class PoolBuilder(pool: List<PaperCard>) : SealedDeckBuilder(pool.toMutableList()) {
        override fun addLands(
            counts: IntArray,
            edition: String,
        ) {
            if (counts.all { it == 0 }) counts[0] = 1
            super.addLands(counts, edition)
        }
    }

    fun complete(
        set: String,
        seed: Long,
        picks: List<String>,
        packSets: List<String>? = null,
    ): DraftResult {
        val sets = draftSets(set, packSets)
        return replay(sets, seed, picks) { draft, _, _ ->
            require(!draft.hasNextChoice()) { "Draft is not complete" }
            // Small expansions often have no basic lands. Pick a fixed printing for reproducible replays.
            val editions = FModel.getMagicDb().editions
            val basics = sets.firstOrNull { editions.get(it).hasBasicLands() } ?: "FDN"
            val pool = draft.localPlayerPool()
            DraftResult(
                pool = pool.map { it.name },
                botDecks = draft.opposingPlayers.map { botDeck(it as LimitedPlayerAI, basics) },
                suggestedDeck = suggestedDeck(pool, basics),
            )
        }
    }

    internal fun botDeck(
        player: LimitedPlayerAI,
        basics: String,
    ): List<String> {
        val deck =
            try {
                player.buildDeck(basics)
            } catch (e: RuntimeException) {
                if (e.message != "Add Lands to empty deck list!") throw e
                return suggestedDeck(player.deck.getOrCreate(DeckSection.Sideboard).toFlatList(), basics)
            }
        return deck.main.toFlatList().map { it.name }
    }

    internal fun suggestedDeck(
        pool: List<PaperCard>,
        basics: String,
    ): List<String> = PoolBuilder(pool).buildDeck(basics).main.toFlatList().map { it.name }

    fun sealed(
        set: String,
        seed: Long,
    ): SealedPool =
        seeded(seed) {
            val product = UnOpenedProduct(FModel.getMagicDb().boosters.get(supported(set)))
            SealedPool(List(SEALED_PACKS) { product.get() }.flatten().map { it.name })
        }

    private fun draftSets(
        set: String,
        packSets: List<String>?,
    ): List<String> {
        val sets = packSets ?: List(HeadlessBoosterDraft.PACK_COUNT) { set }
        require(sets.size == HeadlessBoosterDraft.PACK_COUNT && sets.first().equals(set, ignoreCase = true)) {
            "Choose one set for each of the three booster rounds"
        }
        return sets.map { it.uppercase() }
    }

    private fun <T> replay(
        sets: List<String>,
        seed: Long,
        picks: List<String>,
        result: (HeadlessBoosterDraft, Int, Int) -> T,
    ): T =
        seeded(seed) {
            sets.distinct().forEach { supported(it) }
            val draft = HeadlessBoosterDraft(sets)
            var lastPickRound = draft.round
            var picksInRound = 0
            picks.forEachIndexed { index, name ->
                val card =
                    draft.currentPackPaperCards().firstOrNull { it.name == name }
                        ?: throw IllegalArgumentException("Pick ${index + 1} ($name) is not in the current pack")
                if (draft.round != lastPickRound) {
                    lastPickRound = draft.round
                    picksInRound = 0
                }
                check(draft.chooseLocally(card)) { "Draft rejected pick ${index + 1} ($name)" }
                picksInRound++
            }
            result(draft, lastPickRound, picksInRound)
        }

    // Catalog generation and command validation use the same Forge resources.
    fun isSupported(code: String): Boolean =
        // Commander uses a different deck format. Conspiracy needs in-draft choices in the desktop UI.
        code != "CNS" && code != "CN2" &&
            FModel.getMagicDb().boosters.get(code) != null &&
            FModel.getMagicDb().editions.get(code)?.draftType == CardEdition.DraftType.Normal &&
            File(ForgeConstants.DRAFT_RANKINGS_FOLDER, "${code.lowercase()}.rnk").isFile

    internal fun supported(set: String): String {
        val code = set.uppercase()
        require(isSupported(code)) { "Unsupported limited set: $set" }
        BrowserPrintSheets.install()
        // Plain rarity slots filter the loaded database before Forge asks for a named sheet.
        // Prime the edition first so the first booster sees every printing, even on a cold worker.
        FModel.getMagicDb().printSheets.get("$code cards")
        return code
    }

    /** Packs, bot land editions and bot deck building draw from Forge's per-thread generator. */
    internal fun <T> seeded(
        seed: Long,
        block: () -> T,
    ): T {
        val previous = MyRandom.getRandom()
        MyRandom.setRandom(Random(seed))
        try {
            return block()
        } finally {
            MyRandom.setRandom(previous)
        }
    }
}
