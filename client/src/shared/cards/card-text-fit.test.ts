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

function miniatureRules(height: (size: number) => number, limit = '12px') {
  const { box, fonts, element } = rulesBox()
  const style = {
    fontSize: '6px',
    paddingTop: '10px',
    paddingBottom: '10px',
    getPropertyValue: (name: string) => (name === '--card-rules-max' ? limit : ''),
  }
  Object.defineProperty(globalThis, 'getComputedStyle', { value: () => style })
  Object.assign(box, {
    childElementCount: 1,
    firstElementChild: {
      get offsetHeight() {
        return height(parseFloat(box.style.fontSize || style.fontSize))
      },
    },
  })
  return { box, fonts, element }
}

test('a hand face grows to the limit, then refits when wrapping changes', async () => {
  let lines = 1
  const { box, fonts, element } = miniatureRules((size) => size * lines)
  const stop = fitCardText(element, 'rules')
  await Promise.resolve()
  expect(box.style.fontSize).toBe('12px')
  lines = 7
  fonts.dispatchEvent(new Event('loadingdone'))
  await Promise.resolve()
  expect(parseFloat(box.style.fontSize) * lines).toBeWithin(56, 81)
  lines = 13
  fonts.dispatchEvent(new Event('loadingdone'))
  await Promise.resolve()
  expect(box.style.fontSize).toBe('')
  stop()
})

test('a wrap that exceeds the padded box keeps the last fitting size', async () => {
  const { box, element } = miniatureRules((size) => (size <= 8 ? 48 : 85))
  const stop = fitCardText(element, 'rules')
  await Promise.resolve()
  expect(box.style.fontSize).toBe('8px')
  stop()
})

test('other miniature faces keep their base size', async () => {
  const { box, element } = miniatureRules(() => 12, '')
  const stop = fitCardText(element, 'rules')
  await Promise.resolve()
  expect(box.style.fontSize).toBe('')
  stop()
})

test('grown rules stay above the power and toughness badge even without scroll overflow', async () => {
  const { box, element } = miniatureRules((size) => size * 6)
  Object.assign(element.firstElementChild!, { offsetTop: 20 })
  Object.assign(box, { nextElementSibling: { offsetTop: 75, offsetHeight: 13 } })
  const stop = fitCardText(element, 'rules')
  await Promise.resolve()
  expect(box.style.fontSize).toBe('9px')
  stop()
})
