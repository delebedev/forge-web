import { expect, test } from 'bun:test'
import { localStore, sessionStore } from './browser-storage'
import { canShowInstallGuide, dismissInstall, finishedOnPhone, suggestInstall } from './install'

test('only iPhone Safari offers instructions after play, and dismissal leaves the menu available', () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  const phone = {
    userAgent: 'iPhone; CPU iPhone OS 18_6 Version/18.6 Safari/604.1',
    standalone: false,
  }
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: phone })
  try {
    expect(suggestInstall()).toBe(false)
    finishedOnPhone()
    expect(suggestInstall()).toBe(true)
    dismissInstall()
    expect(suggestInstall()).toBe(false)
    expect(canShowInstallGuide()).toBe(true)
    phone.standalone = true
    expect(canShowInstallGuide()).toBe(false)
    phone.standalone = false
    phone.userAgent = 'Macintosh Version/18.6 Safari/604.1'
    expect(canShowInstallGuide()).toBe(false)
  } finally {
    localStore.removeItem('forge:install-guide-seen')
    sessionStore.removeItem('forge:finished-on-phone')
    if (previous) {
      Object.defineProperty(globalThis, 'navigator', previous)
    } else {
      Reflect.deleteProperty(globalThis, 'navigator')
    }
  }
})
