import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { LoadingNote } from '../../client/src/features/match/LoadingNote'
import { loadingMessages } from '../../client/src/shared/loading-messages'
import { LoadingStatus } from '../../client/src/shared/ui/LoadingStatus'

function LoadingNoteFixture() {
  const [waiting, setWaiting] = useState(false)
  const [retrying, setRetrying] = useState(false)
  return (
    <>
      <button onClick={() => setWaiting(true)}>Start loading</button>
      <button onClick={() => setRetrying(true)}>Retry connection</button>
      {waiting && (
        <LoadingStatus
          title="Starting game"
          detail={retrying ? 'Connection interrupted.' : undefined}
          note={<LoadingNote when="start" suppressed={retrying} />}
        />
      )}
    </>
  )
}

await loadingMessages.load()
const root = document.body.appendChild(document.createElement('div'))
Object.assign(root.style, { position: 'fixed', inset: '0', zIndex: '9999' })
createRoot(root).render(<LoadingNoteFixture />)
