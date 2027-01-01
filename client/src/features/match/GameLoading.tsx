import type { GreSessionSnapshot } from '@engine/runtime/gre-session'
import { LoadingStatus } from '@shared/ui/LoadingStatus'
import { LoadingNote } from './LoadingNote'
import { useTablePeople } from './people'
import { listNames } from './tabletop/player-names'

export function TableLoading({ format }: { format?: string | undefined }) {
  const people = useTablePeople()
  const away = people ? [...people.away].flatMap((id) => people.names.get(id) ?? []) : []
  return (
    <LoadingStatus
      overlay
      note={<LoadingNote when="friends" format={format} suppressed={!!away.length} />}
      title="Dealing opening hands"
      detail={
        away.length ? `Waiting for ${listNames(away)} to reconnect.` : 'Waiting for the table.'
      }
    />
  )
}

export function GameLoading({
  format,
  recovering,
  puzzle,
  position,
  progress,
  status,
  onCancel,
}: {
  format?: string | undefined
  recovering: boolean
  puzzle: boolean
  position: boolean
  status: string | undefined
  progress: GreSessionSnapshot['browserProgress']
  onCancel: (() => void) | undefined
}) {
  const title = recovering
    ? 'Resuming game'
    : position
      ? 'Opening position'
      : puzzle
        ? 'Opening puzzle'
        : 'Starting game'
  const measured = progress && progress.total > 0 ? progress : null
  const percent = measured
    ? Math.min(100, Math.max(0, Math.floor((measured.done * 100) / measured.total)))
    : 0
  const label = measured?.kind === 'rules' ? 'Loading rules' : 'Replaying moves'
  return (
    <LoadingStatus
      overlay
      note={
        <LoadingNote
          when={recovering ? 'resume' : 'start'}
          format={puzzle ? 'puzzle' : format}
          suppressed={position || !!status}
        />
      }
      title={title}
      progress={measured ? { label, percent } : undefined}
      detail={
        measured
          ? `${label} · ${measured.kind === 'rules' ? `${percent}%` : `${measured.done} of ${measured.total}`}`
          : status
      }
      slowDetail={
        status
          ? undefined
          : recovering
            ? 'Restoring your position can take a little longer.'
            : 'The first game can take a little longer.'
      }
      action={onCancel ? { label: 'Cancel', onClick: onCancel } : undefined}
    />
  )
}
