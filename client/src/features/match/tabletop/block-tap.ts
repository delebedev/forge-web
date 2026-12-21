import type { Scene } from './projection'

type Blocks = Pick<Scene, 'legal' | 'pairs'>

const offered = (scene: Blocks, id: number) =>
  scene.legal.filter(([from]) => from === id).map(([, to]) => to)

/** True when every attacker offered to this blocker is already assigned to it. */
export function blockerFull(scene: Blocks, id: number) {
  const held = scene.pairs.filter(([from]) => from === id).map(([, to]) => to)
  return held.length > 0 && offered(scene, id).every((to) => held.includes(to))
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
  if (selected != null && offered(scene, selected).includes(id)) {
    return [selected, id]
  }
  const held = scene.pairs.filter(([from]) => from === id)
  if (held.length === 1 && blockerFull(scene, id)) {
    return held[0]
  }
  return offered(scene, id).length ? 'select' : undefined
}
