import { localStore } from '@shared/browser-storage'

const KEY = 'forge:constructed:previousOpponent'

export function previousConstructedOpponent(): string | null {
  return localStore.getItem(KEY)
}

export function rememberConstructedOpponent(id: string | undefined): void {
  if (id?.startsWith('precon:')) {
    localStore.setItem(KEY, id)
  } else {
    localStore.removeItem(KEY)
  }
}
