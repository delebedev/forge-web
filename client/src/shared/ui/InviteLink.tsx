import { useState } from 'react'
import { Button } from './Button'
import { TextField } from './Field'

export function InviteLink({
  link,
  variant = 'secondary',
}: {
  link: string
  variant?: 'primary' | 'secondary'
}) {
  const [status, setStatus] = useState<'ready' | 'copied' | 'manual'>('ready')

  async function copy() {
    try {
      await navigator.clipboard.writeText(link)
      setStatus('copied')
    } catch {
      setStatus('manual')
    }
  }

  return (
    <>
      {status === 'manual' && (
        <TextField
          aria-label="Invite link"
          readOnly
          autoFocus
          value={link}
          onFocus={(event) => event.currentTarget.select()}
        />
      )}
      <Button variant={variant} onClick={() => void copy()}>
        {status === 'copied' ? 'Link copied' : 'Copy invite link'}
      </Button>
    </>
  )
}
