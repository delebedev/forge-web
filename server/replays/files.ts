import { constants } from 'node:fs'
import { open, rename, stat, unlink } from 'node:fs/promises'
import { InvalidReplay } from './journal.ts'

// Replay file names under the storage root and the durable writes that publish them.

export async function length(path: string): Promise<number> {
  try {
    return (await stat(path)).size
  } catch {
    return 0
  }
}

/** Writes `member` at `committedBytes`, dropping any unacknowledged tail, and syncs it before returning. */
export async function appendMember(file: string, committedBytes: number, member: Uint8Array) {
  const handle = await open(file, constants.O_CREAT | constants.O_WRONLY)
  try {
    if ((await handle.stat()).size > committedBytes) {
      await handle.truncate(committedBytes)
    }
    if ((await handle.stat()).size !== committedBytes) {
      throw new InvalidReplay('Replay journal is shorter than its commit record')
    }
    let written = 0
    while (written < member.length) {
      written += (
        await handle.write(member, written, member.length - written, committedBytes + written)
      ).bytesWritten
    }
    await handle.sync()
  } finally {
    await handle.close()
  }
}

/** Publishes `bytes` through a synced temporary file and an atomic rename. */
export async function writeAtomic(file: string, bytes: Uint8Array) {
  const slash = file.lastIndexOf('/')
  const temporary = `${file.slice(0, slash + 1)}.${file.slice(slash + 1)}.${process.hrtime.bigint()}.tmp`
  try {
    const handle = await open(temporary, 'w')
    try {
      let written = 0
      while (written < bytes.length) {
        written += (await handle.write(bytes, written, bytes.length - written, written))
          .bytesWritten
      }
      await handle.sync()
    } finally {
      await handle.close()
    }
    await rename(temporary, file)
  } finally {
    await unlink(temporary).catch(() => {})
  }
}
