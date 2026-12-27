package forge.web.browser.limited

import kotlinx.serialization.Serializable
import java.security.SecureRandom
import java.util.UUID

private const val MAX_ROOMS = 32
private const val IDLE_MS = 2 * 60 * 60 * 1000L
private const val MIN_SEATS = 2
private const val MAX_SEATS = 8

@Serializable
internal data class FriendDraftCreate(val name: String, val seats: Int, val packSets: List<String>)

@Serializable
internal data class FriendDraftJoin(val name: String)

@Serializable
internal data class FriendDraftStart(val fillWithBots: Boolean)

@Serializable
internal data class FriendDraftMatchTable(val code: String)

@Serializable
internal data class FriendDraftRoomView(
    val code: String,
    val host: Boolean,
    val seat: Int?,
    val people: List<String>,
    val limit: Int,
    val bots: Int,
    val packSets: List<String>,
    val started: Boolean,
    val draft: FriendDraftSeatView?,
    val matchTable: String?,
)

internal class FriendDraftProblem(val status: Int, message: String) : RuntimeException(message)

private class Room(
    val code: String,
    val owner: String,
    val limit: Int,
    val packSets: List<String>,
    name: String,
    now: Long,
) {
    val people = linkedMapOf(owner to name)
    var touched = now
    var bots = 0
    var pod: FriendDraftPod? = null
    var matchTable: String? = null

    fun view(browser: String?): FriendDraftRoomView {
        val seat = people.keys.indexOf(browser).takeIf { it >= 0 }
        return FriendDraftRoomView(
            code, browser == owner, seat?.plus(1), people.values.toList(), limit, bots, packSets,
            pod != null, seat?.let { pod?.view(it) }, seat?.let { matchTable },
        )
    }
}

/** One lock owns membership and Forge's shared Limited state. A browser sees only its own cards. */
internal class FriendDraftRooms(
    private val now: () -> Long = System::currentTimeMillis,
) {
    private val rooms = mutableMapOf<String, Room>()
    private val seeds = SecureRandom()

    @Synchronized
    fun create(
        browser: String,
        request: FriendDraftCreate,
    ): FriendDraftRoomView {
        rooms.values.removeIf { now() - it.touched > IDLE_MS }
        val name = playerName(request.name)
        if (request.seats !in MIN_SEATS..MAX_SEATS) fail(400, "Choose 2 to 8 seats.")
        if (request.packSets.size != 3 || request.packSets.any { !BrowserLimited.isSupported(it) }) {
            fail(400, "Choose a supported set for each of the three boosters.")
        }
        rooms.values.firstOrNull { it.owner == browser && it.pod?.finished != true }?.let { return it.view(browser) }
        if (rooms.size >= MAX_ROOMS) fail(503, "There are too many open drafts.")
        val code = UUID.randomUUID().toString().replace("-", "")
        val room = Room(code, browser, request.seats, request.packSets, name, now())
        rooms[code] = room
        return room.view(browser)
    }

    @Synchronized
    fun view(
        code: String,
        browser: String?,
    ): FriendDraftRoomView = room(code, browser).view(browser)

    @Synchronized
    fun join(
        code: String,
        browser: String,
        request: FriendDraftJoin,
    ): FriendDraftRoomView {
        val room = room(code, browser)
        if (browser in room.people) return room.view(browser)
        if (room.pod != null) fail(409, "This draft already started.")
        if (room.people.size >= room.limit) fail(409, "The draft lobby is full.")
        val name = playerName(request.name)
        if (room.people.values.any { it.equals(name, ignoreCase = true) }) fail(409, "That name is already taken.")
        room.people[browser] = name
        room.touched = now()
        return room.view(browser)
    }

    @Synchronized
    fun start(
        code: String,
        browser: String?,
        request: FriendDraftStart,
    ): FriendDraftRoomView {
        val room = room(code, browser)
        if (browser != room.owner) fail(403, "Only the host can start the draft.")
        if (room.pod != null) return room.view(browser)
        val humans = room.people.size
        val seats = if (request.fillWithBots) room.limit else humans
        if (seats < MIN_SEATS) fail(409, "At least two seats are needed.")
        room.pod = FriendDraftPod(room.packSets, humans, seats, seeds.nextLong())
        room.bots = seats - humans
        return room.view(browser)
    }

    @Synchronized
    fun pick(
        code: String,
        browser: String?,
        request: FriendDraftPick,
    ): FriendDraftRoomView {
        val room = room(code, browser)
        val seat = room.people.keys.indexOf(browser)
        if (seat < 0) fail(403, "Join the draft before picking.")
        val pod = room.pod ?: fail(409, "The draft has not started.")
        if (!pod.pick(seat, request)) fail(409, "That pick no longer belongs to your current booster.")
        return room.view(browser)
    }

    @Synchronized
    fun linkMatchTable(
        code: String,
        browser: String?,
        request: FriendDraftMatchTable,
    ): FriendDraftRoomView {
        val room = room(code, browser)
        if (browser != room.owner) fail(403, "Only the draft host can open its match table.")
        if (room.pod?.finished != true || room.people.size != 2) {
            fail(409, "A shared match table needs a completed draft with two people.")
        }
        if (!request.code.matches(Regex("[a-f0-9]{32}"))) fail(400, "Invalid private table link.")
        room.matchTable = request.code
        return room.view(browser)
    }

    @Synchronized
    fun leave(
        code: String,
        browser: String?,
    ) {
        val room = room(code, browser)
        if (browser == room.owner) {
            rooms.remove(code)
        } else if (room.pod == null && browser in room.people) {
            room.people.remove(browser)
        }
    }

    private fun room(
        code: String,
        browser: String?,
    ): Room {
        val room = rooms[code] ?: fail(404, "This draft is closed or the invite is invalid.")
        if (now() - room.touched > IDLE_MS) {
            rooms.remove(code)
            fail(404, "This draft expired.")
        }
        if (browser in room.people) room.touched = now()
        return room
    }

    private fun playerName(value: String): String {
        val name = value.trim()
        if (name.isEmpty() || name.length > 24 || name.any { it.isISOControl() }) fail(400, "Enter a name from 1 to 24 characters.")
        return name
    }

    private fun fail(
        status: Int,
        message: String,
    ): Nothing = throw FriendDraftProblem(status, message)
}
