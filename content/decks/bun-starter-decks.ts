import { loadStarterDecks } from './starter-decks.ts'
import green from './Pauper Green Stompy.txt' with { type: 'text' }
import red from './Pauper Red Burn.txt' with { type: 'text' }
import blue from './Pauper Blue Tempo.txt' with { type: 'text' }
import white from './Pauper White Lifegain.txt' with { type: 'text' }
import black from './Pauper Black Sacrifice.txt' with { type: 'text' }
import atraxa from './commander/Atraxa - Counter Growth.txt' with { type: 'text' }
import krenko from './commander/Krenko - Goblin Swarm.txt' with { type: 'text' }
import teval from './commander/Teval - Graveyard Lands.txt' with { type: 'text' }
import vivi from './commander/Vivi - Spellslinger.txt' with { type: 'text' }
import yshtola from "./commander/Y'shtola - Spell Control.txt" with { type: 'text' }

// Static imports embed the lists in the compiled server binary.
const lists: Record<string, string> = {
  'Pauper Green Stompy.txt': green,
  'Pauper Red Burn.txt': red,
  'Pauper Blue Tempo.txt': blue,
  'Pauper White Lifegain.txt': white,
  'Pauper Black Sacrifice.txt': black,
  'commander/Atraxa - Counter Growth.txt': atraxa,
  'commander/Krenko - Goblin Swarm.txt': krenko,
  'commander/Teval - Graveyard Lands.txt': teval,
  'commander/Vivi - Spellslinger.txt': vivi,
  "commander/Y'shtola - Spell Control.txt": yshtola,
}

export const starterDecks = loadStarterDecks((file) => lists[file])
