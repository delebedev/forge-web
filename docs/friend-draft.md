# Draft with friends

With the draft service enabled, choose **Draft with friends** on the Draft page.
Pick the seat limit and the sets for Pack A, Pack B and Pack C. Share the lobby
link with your friends. Guests can join with their own names. Start with the
people who joined, or let bots fill the empty seats.

After all players have chosen a card, Forge passes the packs. Reloading in the
same browser keeps your seat. When the draft finishes, build a deck and save
the main deck and sideboard with **Copy decklist** or **Download .txt**. From the finished deck editor, **New Draft with Friends** opens a fresh setup. The previous invite still opens its drafted pool while the room is available.

## Enable the companion service

The draft service runs Forge's JVM draft engine. The web process continues to
serve accounts and decks. Draft rooms are in memory and last until the service
restarts or the room expires after two idle hours. The relay shares only the
current player's own pack and pool.

From a bootstrapped checkout, build the card catalog and run the service.

```sh
./leyline/gradlew -p browser-engine friendDraftService
```

The service listens on `127.0.0.1:8092` by default. Use
`FORGE_DRAFT_HOST` and `FORGE_DRAFT_PORT` to set the internal listener.
In development, Vite sends draft requests to that default. Set
`FORGE_FRIEND_DRAFT_URL` when the service runs elsewhere.

In production, place the draft service on a private network and route
`/api/friend-drafts` to it from the same origin as Forge Web. For example,
add this block ahead of the generic API location, with `drafts` as the
service's internal DNS name.

```nginx
location ^~ /api/friend-drafts {
    access_log off;
    proxy_pass http://drafts:8092;
    proxy_set_header Host $http_host;
    proxy_set_header X-Forwarded-Proto $forge_external_proto;
    add_header Cache-Control "no-store" always;
}
```

`GET /api/friend-drafts/status` should return `{"enabled":true}`.
Run `node browser-engine/tools/check-friend-draft-service.mjs` against a
development instance with the draft service enabled. Set
`FRIEND_DRAFT_TEST_URL` to its URL and configure the non-production login
fixture to use the fixed code `123456`.

## Play a draft match

After a draft, build a deck with at least 40 main-deck cards. With two
human drafters, the draft host chooses **Play Draft Match** and the guest
chooses **Join Draft Match** in their own deck editor once the table is
ready. For larger pods, one player opens a match and shares its invite.
The other uses **Join with a match invite**. The deck editor transfers
each player's main deck and sideboard.

You can also open a **Draft** table from **Play with a friend** and import
an exported list. Both players keep their drafted sideboards. Between
games, return to the table to choose your deck again after sideboarding.
