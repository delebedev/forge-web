-- SQLite cannot drop NOT NULL in place. The rowid is the order letters were sent in, so it is copied too.
CREATE TABLE player_letters_new (
    id TEXT NOT NULL PRIMARY KEY,
    player_id TEXT NULL REFERENCES web_players(player_id) ON DELETE CASCADE,
    device_id TEXT NULL,
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    flavor TEXT NOT NULL,
    created_at TEXT NOT NULL,
    expires_at TEXT NULL,
    read_at TEXT NULL,
    CHECK ((player_id IS NULL) <> (device_id IS NULL))
);

INSERT INTO player_letters_new (rowid, id, player_id, title, body, flavor, created_at, read_at)
SELECT rowid, id, player_id, title, body, flavor, created_at, read_at FROM player_letters;

DROP TABLE player_letters;
ALTER TABLE player_letters_new RENAME TO player_letters;

CREATE INDEX player_letters_unread ON player_letters (player_id) WHERE read_at IS NULL;
CREATE INDEX player_letters_unread_device ON player_letters (device_id) WHERE read_at IS NULL;
