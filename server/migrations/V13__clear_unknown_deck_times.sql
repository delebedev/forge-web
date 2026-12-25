-- V1's column default stored its own text instead of a time, and saves never set the column.
-- Empty means unknown; every save now writes the time.
UPDATE decks SET updated_at = '' WHERE updated_at = 'datetime(''now'')';
