// Static imports embed these files in a compiled binary; `bun run` reads them from the repository.
import v1 from '../migrations/V1__product_schema.sql' with { type: 'text' }
import v2 from '../migrations/V2__index_decks_by_player.sql' with { type: 'text' }
import v3 from '../migrations/V3__match_outcomes.sql' with { type: 'text' }
import v4 from '../migrations/V4__generated_puzzles.sql' with { type: 'text' }
import v5 from '../migrations/V5__roadmap.sql' with { type: 'text' }
import v6 from '../migrations/V6__ship_draft_and_play.sql' with { type: 'text' }
import v7 from '../migrations/V7__browser_course_plays.sql' with { type: 'text' }
import v8 from '../migrations/V8__puzzle_rating_device.sql' with { type: 'text' }
import v9 from '../migrations/V9__course_records.sql' with { type: 'text' }
import v10 from '../migrations/V10__drop_engine_tables.sql' with { type: 'text' }
import v11 from '../migrations/V11__keep_match_outcomes.sql' with { type: 'text' }
import v12 from '../migrations/V12__player_letters.sql' with { type: 'text' }
import v13 from '../migrations/V13__clear_unknown_deck_times.sql' with { type: 'text' }
import v14 from '../migrations/V14__drop_roadmap.sql' with { type: 'text' }
import v15 from '../migrations/V15__letter_recipients.sql' with { type: 'text' }
import cardImagesPath from '../../content/card-images.sqlite' with { type: 'file' }

export interface MigrationScript {
  script: string
  sql: string
}

export const migrationScripts: MigrationScript[] = [
  { script: 'V1__product_schema.sql', sql: v1 },
  { script: 'V2__index_decks_by_player.sql', sql: v2 },
  { script: 'V3__match_outcomes.sql', sql: v3 },
  { script: 'V4__generated_puzzles.sql', sql: v4 },
  { script: 'V5__roadmap.sql', sql: v5 },
  { script: 'V6__ship_draft_and_play.sql', sql: v6 },
  { script: 'V7__browser_course_plays.sql', sql: v7 },
  { script: 'V8__puzzle_rating_device.sql', sql: v8 },
  { script: 'V9__course_records.sql', sql: v9 },
  { script: 'V10__drop_engine_tables.sql', sql: v10 },
  { script: 'V11__keep_match_outcomes.sql', sql: v11 },
  { script: 'V12__player_letters.sql', sql: v12 },
  { script: 'V13__clear_unknown_deck_times.sql', sql: v13 },
  { script: 'V14__drop_roadmap.sql', sql: v14 },
  { script: 'V15__letter_recipients.sql', sql: v15 },
]

export const cardImagesFile: string = cardImagesPath
