import { useSyncExternalStore } from 'react'
import type { GateName } from '@contract/feature-gates'
import { featureGates } from './feature-gates'

const subscribe = (listener: () => void) => featureGates.subscribe(listener)

/** Whether this page has the feature. It can only change from on to off, at a move to another page. */
export function useGate(name: GateName): boolean {
  const isOn = () => featureGates.isOn(name)
  return useSyncExternalStore(subscribe, isOn, isOn)
}
