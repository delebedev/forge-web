CREATE TABLE player_letters (
    id TEXT NOT NULL PRIMARY KEY,
    player_id TEXT NOT NULL REFERENCES web_players(player_id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    flavor TEXT NOT NULL,
    created_at TEXT NOT NULL,
    read_at TEXT NULL
);

CREATE INDEX player_letters_unread ON player_letters (player_id) WHERE read_at IS NULL;
