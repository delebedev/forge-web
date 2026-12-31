import { optionsFor } from './pieces'
import type { Scene } from './projection'

type Blocks = Pick<Scene, 'phase' | 'legal' | 'pairs' | 'attackOptions'>

const held = (scene: Blocks, id: number) =>
  scene.pairs.filter(([from]) => from === id).map(([, to]) => to)

/** True when every attacker offered to this blocker is already assigned to it. */
export function blockerFull(scene: Blocks, id: number) {
  const blocks = held(scene, id)
  return blocks.length > 0 && optionsFor(scene, id).every((to) => blocks.includes(to))
}

/** Where a drag may take a blocker: only attackers it does not block yet. */
export function dragTargets(scene: Blocks, id: number) {
  const options = optionsFor(scene, id)
  if (scene.phase !== 'block') {
    return options
  }
  const blocks = held(scene, id)
  return options.filter((to) => !blocks.includes(to))
}

/**
 * What a tap on `id` does while declaring blockers: toggle a block, select a
 * blocker, or nothing. A blocker that may take another attacker is selected
 * again, and a selected blocker frees one of its blocks by tapping that attacker.
 * A full blocker with a single block is freed by tapping it.
 */
export function blockTap(
  scene: Blocks,
  selected: number | null,
  id: number,
): [number, number] | 'select' | undefined {
  if (selected != null && optionsFor(scene, selected).includes(id)) {
    return [selected, id]
  }
  const blocks = held(scene, id)
  if (blocks.length === 1 && blockerFull(scene, id)) {
    return [id, blocks[0]!]
  }
  return optionsFor(scene, id).length ? 'select' : undefined
}

/** What completes the block once a blocker is picked up. */
export function blockHint(scene: Blocks, selected: number, reach: boolean) {
  if (reach) {
    return 'Pick from the row below.'
  }
  return held(scene, selected).length
    ? 'Tap an attacker to block it, or a blocked one to free it.'
    : 'Tap an attacker to block it.'
}

export function blockEditHint(scene: Blocks, assigned: ReadonlySet<number>) {
  if (!assigned.size) {
    return ''
  }
  return [...assigned].every((id) => Array.isArray(blockTap(scene, null, id)))
    ? 'Select a blocker to undo its block.'
    : 'Select a blocker to change blocks.'
}
