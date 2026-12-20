import type { GreDebugWindow } from '../../client/src/engine/debug/gre-debug-contract'

declare global {
  interface Window extends GreDebugWindow {}
}
