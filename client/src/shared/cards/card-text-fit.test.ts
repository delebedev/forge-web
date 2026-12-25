import { afterEach, expect, test } from 'bun:test'
import { fitCardText } from './card-text-fit'

const names = ['document', 'getComputedStyle'] as const
const originals = names.map((name) => Object.getOwnPropertyDescriptor(globalThis, name))

afterEach(() => {
  names.forEach((name, i) => {
    const original = originals[i]
    if (original) {
      Object.defineProperty(globalThis, name, original)
    } else {
      Reflect.deleteProperty(globalThis, name)
    }
  })
})

function rulesBox() {
  const fonts = Object.assign(new EventTarget(), { status: 'loaded' })
  const style = {
    fontSize: '',
    removeProperty() {
      this.fontSize = ''
    },
  }
  const box = { isConnected: true, clientHeight: 100, scrollHeight: 100, dataset: {}, style }
  const stub = (name: (typeof names)[number], value: unknown) =>
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value })
  stub('document', { fonts })
  stub('getComputedStyle', () => ({ fontSize: '14px' }))
  return { box, fonts, element: box as unknown as HTMLElement }
}

test('fits card text again when a font that wraps it differently has loaded', async () => {
  const { box, fonts, element } = rulesBox()
  const stop = fitCardText(element, 'rules')
  await Promise.resolve()
  expect(box.style.fontSize).toBe('')

  box.scrollHeight = 120
  fonts.dispatchEvent(new Event('loadingdone'))
  await Promise.resolve()
  expect(parseFloat(box.style.fontSize)).toBeLessThan(14)
  stop()
})

test('leaves card text alone after it is gone', async () => {
  const { box, fonts, element } = rulesBox()
  fitCardText(element, 'rules')()
  box.scrollHeight = 120
  fonts.dispatchEvent(new Event('loadingdone'))
  await Promise.resolve()
  expect(box.style.fontSize).toBe('')
})
