interface StarterDeckEntry {
  file: string
  preview?: { color: string; cover: string; description: string }
}

/**
 * The first Commander decks take the computer seats nobody chose a deck for. Keep Krenko last:
 * its Goblin tokens flood the board.
 */
const inventory: StarterDeckEntry[] = [
  {
    file: 'Pauper Green Stompy.txt',
    preview: { color: 'G', cover: 'Llanowar Elves', description: 'Mana elves and big creatures.' },
  },
  {
    file: 'Pauper Red Burn.txt',
    preview: {
      color: 'R',
      cover: 'Lightning Bolt',
      description: 'Fast threats and direct damage.',
    },
  },
  {
    file: 'Pauper Blue Tempo.txt',
    preview: {
      color: 'U',
      cover: 'Delver of Secrets',
      description: 'Stay ahead with evasive threats and answers.',
    },
  },
  {
    file: 'Pauper White Lifegain.txt',
    preview: {
      color: 'W',
      cover: 'Soul Warden',
      description: 'Grow your board and your life total.',
    },
  },
  {
    file: 'Pauper Black Sacrifice.txt',
    preview: {
      color: 'B',
      cover: 'Carrion Feeder',
      description: 'Turn small creatures into lasting advantage.',
    },
  },
  { file: 'commander/Atraxa - Counter Growth.txt' },
  { file: 'commander/Giada - Angel Tribal.txt' },
  { file: 'commander/Teval - Graveyard Lands.txt' },
  { file: 'commander/Vivi - Spellslinger.txt' },
  { file: "commander/Y'shtola - Spell Control.txt" },
  { file: 'commander/Cloud - Equipment.txt' },
  { file: 'commander/The Ur-Dragon - Dragon Tribal.txt' },
  { file: 'commander/Hearthhull - Land Sacrifice.txt' },
  { file: 'commander/Krenko - Goblin Swarm.txt' },
]

type Edition = { setCode: string; collectorNumber: string }

/** Read the optional suffix written by the game deck exporter. */
export function gameCard(written: string): { cardName: string; printing?: Edition } {
  const match = /^(.+) \(([A-Z0-9]{1,12})\) ([^\s()]{1,32})$/.exec(written)
  return match
    ? { cardName: match[1]!, printing: { setCode: match[2]!, collectorNumber: match[3]! } }
    : { cardName: written }
}

interface StarterCard {
  printing?: Edition
  cardName: string
  quantity: number
}

/** Reads the sections of a list as the game takes it. Throws on a row that is not a count and a name. */
export function deckSections(text: string) {
  const sections: Record<string, StarterCard[]> = {}
  let section = 'deck'
  for (const line of text.split(/\r?\n/).map((row) => row.trim())) {
    if (line === '') {
      continue
    }
    if (line.startsWith('[') && line.endsWith(']')) {
      section = line.slice(1, -1).toLowerCase()
      if (!['commander', 'deck', 'sideboard', 'companion'].includes(section)) {
        throw new Error(`Unsupported deck section: ${line}`)
      }
      continue
    }
    const row = /^(\d+)\s+(.+)$/.exec(line)
    if (!row) {
      throw new Error(`Invalid deck row: ${line}`)
    }
    ;(sections[section] ??= []).push({ ...gameCard(row[2]!), quantity: Number(row[1]) })
  }
  return {
    mainDeck: sections['deck'] ?? [],
    sideboard: sections['sideboard'] ?? [],
    commandZone: sections['commander'] ?? [],
    ...(sections['companion'] && { companions: sections['companion'] }),
  }
}

/** Reads a bundled list and checks the main deck and commander size. */
export function parseStarterDeck(name: string, text: string) {
  const { mainDeck, sideboard, commandZone } = deckSections(text)
  const totalCards = [...mainDeck, ...commandZone].reduce((sum, card) => sum + card.quantity, 0)
  if (totalCards !== (commandZone.length > 0 ? 100 : 60)) {
    throw new Error(`Invalid starter deck size: ${name}`)
  }
  return {
    request: {
      name,
      format: commandZone.length > 0 ? 'Commander' : 'Timeless',
      mainDeck,
      sideboard,
      commandZone,
    },
    totalCards,
  }
}

export function loadStarterDecks(readList: (file: string) => string | undefined) {
  return inventory.map(({ file, preview }) => {
    const text = readList(file)
    if (text === undefined) {
      throw new Error(`Missing starter deck: ${file}`)
    }
    const name = file.slice(file.lastIndexOf('/') + 1, -4)
    return { file, text, preview, ...parseStarterDeck(name, text) }
  })
}
