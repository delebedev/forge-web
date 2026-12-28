package forge.web.browser.limited

import forge.gamemodes.limited.BoosterDraft
import forge.gamemodes.limited.LimitedPlayerAI
import forge.gamemodes.limited.LimitedPoolType
import forge.item.generation.UnOpenedProduct
import forge.model.FModel
import kotlinx.serialization.Serializable

/** The host replays accepted choices, including a partially picked turn, on a fresh worker. */
@Serializable
internal data class PodRequest(
    val catalogVersion: String,
    val packSets: List<String>,
    val seed: Long,
    val humans: List<Int>,
    val picks: List<PodPick>,
)

@Serializable
internal data class PodPick(
    val seat: Int,
    val turn: Int,
    val packId: Int,
    val slot: Int,
    val card: String,
    val sideboard: Boolean,
)

@Serializable
internal data class PodView(
    val seat: Int,
    val round: Int,
    val pick: Int,
    val turn: Int,
    val packId: Int?,
    val pack: List<String>,
    val pool: List<String>,
    val sidePicks: List<String>,
    val complete: Boolean,
)

private const val SEATS = 8

/** Adapted from frshbeetz's shared pod in #743. Seat numbers are positions around the table. */
internal class DraftPod private constructor(
    sets: List<String>,
    private val humans: Set<Int>,
) : BoosterDraft(LimitedPoolType.Full, SEATS) {
    private val pendingSlots = mutableMapOf<Int, Int>()
    private val pools = List(SEATS) { mutableListOf<String>() }
    private val sides = List(SEATS) { mutableListOf<String>() }
    private var turn = 0
    private var pick = 0
    private var complete = false

    init {
        require(sets.size == 3 && humans.size in 2..SEATS && humans.all { it in 0 until SEATS })
        val suppliers =
            sets.distinct().associateWith {
                UnOpenedProduct(FModel.getMagicDb().boosters.get(BrowserLimited.supported(it)))
            }
        sets.forEach { product.add(suppliers.getValue(it)) }
        setHumanSeats(humans)
        initializeBoosters()
    }

    private fun view(seat: Int): PodView {
        val pack = if (complete || seat in pendingSlots) null else allPlayers[seat].nextChoice()
        return PodView(
            seat,
            minOf(round, numRounds) - 1,
            pick,
            turn,
            pack?.id,
            pack?.map { it.name }.orEmpty(),
            pools[seat].toList(),
            sides[seat].toList(),
            complete,
        )
    }

    private fun accept(choice: PodPick) {
        val seat = choice.seat
        require(!complete && seat in humans && seat !in pendingSlots && choice.turn == turn) { "Expired draft choice" }
        val pack = requireNotNull(allPlayers[seat].nextChoice())
        require(pack.id == choice.packId && pack.getOrNull(choice.slot)?.name == choice.card) { "Card outside the offer" }
        pendingSlots[seat] = choice.slot
        pools[seat].add(choice.card)
        if (choice.sideboard) sides[seat].add(choice.card)

        // Resolve in seating order regardless of network arrival order. Short packs
        // can leave only bots with a choice at the end of a round.
        while (!complete && humans.all { it in pendingSlots || allPlayers[it].nextChoice() == null }) {
            for ((index, player) in allPlayers.withIndex()) {
                val pack = player.nextChoice() ?: continue
                val slot = pendingSlots[index]
                val card =
                    if (slot == null) {
                        requireNotNull((player as LimitedPlayerAI).chooseCard())
                    } else {
                        pack[slot].also { selected ->
                            // Forge removes the first equal card. Put the selected occurrence there
                            // so removing it leaves the other slots in their original order.
                            val first = pack.indexOf(selected)
                            if (first != slot) pack.add(first, pack.removeAt(slot))
                        }
                    }
                check(player.draftCard(card) == true) { "Unsupported in-draft action" }
            }
            pendingSlots.clear()
            passPacks()
            turn++
            pick++
            if (isRoundOver) {
                complete = !startRound()
                if (!complete) pick = 0
            }
        }
    }

    companion object {
        fun replay(request: PodRequest): List<PodView> =
            BrowserLimited.seeded(request.seed) {
                val seats = request.humans.toSet()
                require(seats.size == request.humans.size)
                val pod = DraftPod(request.packSets, seats)
                request.picks.forEach(pod::accept)
                seats.map(pod::view)
            }
    }
}
