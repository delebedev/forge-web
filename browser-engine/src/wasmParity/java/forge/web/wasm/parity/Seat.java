package forge.web.wasm.parity;

import java.util.List;
import leyline.tooling.parity.ScriptedSeat;
import wotc.mtgo.gre.external.messaging.Messages.ClientToGREMessage;

/**
 * Leyline's scripted human seat for its own parity games: it reads only emitted frames and answers one seat's
 * prompts deterministically. The class is internal to Leyline's Kotlin module, so it is reached from Java.
 */
final class Seat {
    private final ScriptedSeat seat;

    Seat(int systemSeatId) {
        seat = new ScriptedSeat(systemSeatId);
    }

    /** The answer to the newest unanswered prompt in {@code frames}, or null when there is none. */
    ClientToGREMessage next(List<byte[]> frames) {
        return seat.next(frames);
    }
}
