package forge.web.browser.limited

import forge.deck.DeckSection
import forge.gamemodes.limited.BoosterDraft
import forge.gamemodes.limited.LimitedPlayerAI
import forge.gamemodes.limited.LimitedPoolType
import forge.item.PaperCard
import forge.item.generation.UnOpenedProduct
import forge.model.FModel
import forge.util.MyRandom
import kotlinx.serialization.Serializable
import java.util.Random

@Serializable
internal data class FriendDraftPick(
    val turn: Int,
    val packId: Int,
    val card: String,
    val sideboard: Boolean = false,
)

@Serializable
internal data class FriendDraftSeatView(
    val round: Int,
    val pick: Int,
    val turn: Int,
    val packId: Int?,
    val pack: List<String>,
    val pool: List<String>,
    val sidePicks: List<String>,
    val waiting: Boolean,
    val finished: Boolean,
)

/** Each human commits one pick per wave. Forge chooses for bots and passes all the boosters. */
internal class FriendDraftPod(
    packSets: List<String>,
    private val humanCount: Int,
    seatCount: Int,
    seed: Long,
) {
    private val random = Random(seed)
    private val draft = withRandom { Draft(packSets, humanCount, seatCount) }
    private val players = draft.allPlayers
    private val pending = mutableMapOf<Int, PaperCard>()
    private val pools = List(humanCount) { mutableListOf<String>() }
    private val sidePicks = List(humanCount) { mutableListOf<String>() }
    private var turn = 0
    private var roundPick = 0
    var finished = false
        private set

    fun view(seat: Int): FriendDraftSeatView {
        val pack = if (finished || seat in pending) null else players[seat].nextChoice()
        return FriendDraftSeatView(
            round = minOf(draft.round - 1, draft.numRounds - 1),
            pick = roundPick,
            turn = turn,
            packId = pack?.id,
            pack = pack?.map { it.name }.orEmpty(),
            pool = pools[seat].toList(),
            sidePicks = sidePicks[seat].toList(),
            waiting = !finished && pack == null,
            finished = finished,
        )
    }

    fun pick(
        seat: Int,
        pick: FriendDraftPick,
    ): Boolean {
        if (finished || pick.turn != turn || seat in pending) return false
        val pack = players[seat].nextChoice() ?: return false
        if (pack.id != pick.packId) return false
        val card = pack.firstOrNull { it.name == pick.card } ?: return false
        pending[seat] = card
        pools[seat].add(card.name)
        if (pick.sideboard) sidePicks[seat].add(card.name)
        withRandom { advance() }
        return true
    }

    private fun advance() {
        while (!finished && (0 until humanCount).all { it in pending || players[it].nextChoice() == null }) {
            for ((seat, player) in players.withIndex()) {
                if (player.nextChoice() == null) continue
                val choice = pending[seat] ?: requireNotNull((player as LimitedPlayerAI).chooseCard())
                check(player.draftCard(choice, DeckSection.Sideboard) == true) { "The booster requires an unsupported draft action" }
            }
            pending.clear()
            draft.passPacks()
            turn++
            roundPick++
            if (draft.isRoundOver()) {
                finished = !draft.startRound()
                if (!finished) roundPick = 0
            }
        }
    }

    private class Draft(
        sets: List<String>,
        humanCount: Int,
        seatCount: Int,
    ) : BoosterDraft(LimitedPoolType.Full, seatCount) {
        init {
            val db = FModel.getMagicDb()
            BrowserPrintSheets.install()
            sets.distinct().forEach { code ->
                require(BrowserLimited.isSupported(code)) { "Unsupported draft set: $code" }
                db.printSheets.get("$code cards")
            }
            val suppliers = sets.distinct().associateWith { UnOpenedProduct(db.boosters.get(it)) }
            sets.forEach { product.add(suppliers.getValue(it)) }
            setHumanSeats((0 until humanCount).toSet())
            initializeBoosters()
        }
    }

    private inline fun <T> withRandom(block: () -> T): T {
        val previous = MyRandom.getRandom()
        MyRandom.setRandom(random)
        try {
            return block()
        } finally {
            MyRandom.setRandom(previous)
        }
    }
}
