package forge.web.browser.limited

import com.sun.net.httpserver.HttpExchange
import com.sun.net.httpserver.HttpServer
import forge.web.browser.runtime.BrowserRuntime
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import java.net.InetSocketAddress
import java.nio.file.Files
import java.util.UUID
import java.util.concurrent.Executors

/** Internal HTTP service. The same-origin Forge Web edge supplies its only LAN listener. */
object FriendDraftServer {
    private const val PATH = "/api/friend-drafts"
    private const val COOKIE = "forge_draft_browser"
    private const val MAX_BODY = 4096
    private val json = Json { encodeDefaults = true }
    private val codePattern = Regex("[a-f0-9]{32}")
    private val browserPattern = Regex("[a-f0-9-]{36}")

    @JvmStatic
    fun main(args: Array<String>) {
        val catalog = args.firstOrNull() ?: error("Pass the Forge Web catalog archive path.")
        val directory = Files.createTempDirectory("forge-friend-drafts")
        check(BrowserRuntime.initialize(catalog, directory.toString(), lazy = true).isNotEmpty()) { "Draft catalog failed to load" }
        val address = System.getenv("FORGE_DRAFT_HOST") ?: "127.0.0.1"
        val port = System.getenv("FORGE_DRAFT_PORT")?.toInt() ?: 8092
        val rooms = FriendDraftRooms()
        val server = HttpServer.create(InetSocketAddress(address, port), 16)
        server.executor = Executors.newFixedThreadPool(12)
        server.createContext(PATH) { exchange ->
            try {
                respond(exchange, rooms)
            } catch (problem: FriendDraftProblem) {
                exchange.send(problem.status, ErrorReply(problem.message ?: "Draft request rejected."))
            } catch (error: Exception) {
                System.err.println("Friend draft request failed (${error.javaClass.simpleName}).")
                error.printStackTrace()
                exchange.send(500, ErrorReply("The draft service could not finish this request."))
            } finally {
                exchange.close()
            }
        }
        server.start()
        println("Forge friend drafts ready on port ${server.address.port}.")
    }

    private fun respond(
        exchange: HttpExchange,
        rooms: FriendDraftRooms,
    ) {
        val method = exchange.requestMethod
        val path = exchange.requestURI.path
        val browser = exchange.browser()
        if (method != "GET" && exchange.requestHeaders.getFirst("Sec-Fetch-Site") == "cross-site") {
            throw FriendDraftProblem(403, "Open the draft from Forge Web.")
        }
        if (path == "$PATH/status" && method == "GET") {
            return exchange.send(200, Availability(true))
        }
        if (path == PATH && method == "POST") {
            val identity = browser ?: UUID.randomUUID().toString()
            val room = rooms.create(identity, exchange.jsonBody<FriendDraftCreate>())
            if (browser == null) exchange.setBrowser(identity)
            return exchange.send(201, room)
        }

        val parts = path.removePrefix("$PATH/").split('/')
        val code = parts.first()
        val action = parts.getOrNull(1)
        if (!codePattern.matches(code) || parts.size > 2) throw FriendDraftProblem(404, "Invalid draft link.")
        when {
            action == null && method == "GET" -> exchange.send(200, rooms.view(code, browser))
            action == "join" && method == "POST" -> {
                val identity = browser ?: UUID.randomUUID().toString()
                val room = rooms.join(code, identity, exchange.jsonBody<FriendDraftJoin>())
                if (browser == null) exchange.setBrowser(identity)
                exchange.send(200, room)
            }
            action == "start" && method == "POST" ->
                exchange.send(200, rooms.start(code, browser, exchange.jsonBody<FriendDraftStart>()))
            action == "match-table" && method == "POST" ->
                exchange.send(200, rooms.linkMatchTable(code, browser, exchange.jsonBody<FriendDraftMatchTable>()))
            action == "pick" && method == "POST" ->
                exchange.send(200, rooms.pick(code, browser, exchange.jsonBody<FriendDraftPick>()))
            action == null && method == "DELETE" -> {
                rooms.leave(code, browser)
                exchange.responseHeaders.set("Cache-Control", "no-store")
                exchange.sendResponseHeaders(204, -1)
            }
            else -> throw FriendDraftProblem(405, "Unsupported draft action.")
        }
    }

    private fun HttpExchange.browser(): String? =
        requestHeaders.getFirst("Cookie")
            ?.split(';')
            ?.map { it.trim() }
            ?.firstOrNull { it.startsWith("$COOKIE=") }
            ?.substringAfter('=')
            ?.takeIf(browserPattern::matches)

    private fun HttpExchange.setBrowser(identity: String) {
        val secure = if (requestHeaders.getFirst("X-Forwarded-Proto") == "https") "; Secure" else ""
        responseHeaders.add("Set-Cookie", "$COOKIE=$identity; Path=$PATH; HttpOnly; SameSite=Strict$secure")
    }

    private inline fun <reified T> HttpExchange.jsonBody(): T {
        if (requestHeaders.getFirst("Content-Type")?.substringBefore(';') != "application/json") {
            throw FriendDraftProblem(415, "Expected a JSON draft request.")
        }
        val bytes = requestBody.readNBytes(MAX_BODY + 1)
        if (bytes.size > MAX_BODY) throw FriendDraftProblem(413, "The draft request is too large.")
        return try {
            json.decodeFromString(bytes.decodeToString())
        } catch (_: IllegalArgumentException) {
            throw FriendDraftProblem(400, "Invalid draft request.")
        }
    }

    private inline fun <reified T> HttpExchange.send(
        status: Int,
        value: T,
    ) {
        val body = json.encodeToString(value).encodeToByteArray()
        responseHeaders.set("Content-Type", "application/json")
        responseHeaders.set("Cache-Control", "no-store")
        sendResponseHeaders(status, body.size.toLong())
        responseBody.use { it.write(body) }
    }

    @Serializable
    private data class Availability(val enabled: Boolean)

    @Serializable
    private data class ErrorReply(val error: String)
}
