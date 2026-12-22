import { describe, expect, test } from 'bun:test'
import type { SavedMessages } from './saved-messages'
import cardType from './saved-messages/choose-card-type.json'
import { shapeDifferences } from './saved-messages-shape'

const saved = cardType as unknown as SavedMessages
/** The saved prompt after `change` edits a copy of it. */
async function differencesAfter(change: (copy: SavedMessages) => void) {
  const copy = structuredClone(saved)
  change(copy)
  return shapeDifferences(saved, copy)
}
const request = (copy: SavedMessages) => copy.messages.at(-1)!.selectNReq!

describe('the shape of saved engine messages', () => {
  test('ids, values before the prompt and repeated messages do not count', async () => {
    const differences = await differencesAfter((copy) => {
      const states = copy.messages.filter((message) => message.gameStateMessage)
      copy.messages.at(-1)!.msgId = 999
      states[0]!.gameStateMessage!.turnInfo!.turnNumber = 7
      copy.messages.splice(1, 0, structuredClone(states[0]!))
    })
    expect(differences).toEqual([])
  })

  test('a lost field, a new field and a changed limit are named', async () => {
    const last = `messages[${saved.messages.length - 1}].selectNReq`
    const differences = await differencesAfter((copy) => {
      delete request(copy).sourceId
      request(copy).maxSel = 2
      copy.messages.at(-1)!.intermissionReq = {}
    })
    expect(differences).toContain(`${last}.sourceId: saved, but the engine no longer sends it`)
    expect(differences).toContain(`${last}.maxSel: saved as 1, the engine now sends 2`)
    expect(differences.join('\n')).toContain('intermissionReq: not saved, but')
  })

  test('a lost option and a changed option label are named', async () => {
    expect((await differencesAfter((copy) => request(copy).ids!.pop())).join('\n')).toContain(
      'selectNReq.ids: saved with 2 entries, the engine now sends 1',
    )
    const relabelled = await differencesAfter((copy) => (request(copy).ids = [2, 1]))
    expect(relabelled.join('\n')).toMatch(/prompt as shown\..*: saved as "Land"/)
  })

  test('a field missing from every message before the prompt is named', async () => {
    const differences = await differencesAfter((copy) => {
      copy.messages.forEach((message) => delete message.gameStateMessage?.turnInfo)
    })
    expect(differences.join('\n')).toMatch(/messages before the prompt: .*turnInfo\.phase: saved/)
  })
})
