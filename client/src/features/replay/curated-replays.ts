import samples from './curated-replays.json' with { type: 'json' }

export type CuratedReplay = (typeof samples)[number]

export const CURATED_REPLAYS: CuratedReplay[] = samples
