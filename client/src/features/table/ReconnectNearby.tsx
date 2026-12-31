import { useEffect, useRef, useState } from 'react'
import { Button } from '@shared/ui/Button'
import { Modal } from '@shared/ui/Modal'
import type { TableState } from '@contract/table-wire'
import { awayPlayers, hostName, isHost } from './TableFrame'
import { InviteCamera } from './InviteCamera'
import type { PairProgress, StartPair } from './nearby-pair'
import styles from './ReconnectNearby.module.css'

export function ReconnectNearby({
  table,
  pair,
  onClose,
}: {
  table: TableState | { seat: number; game: number; host: string }
  pair: StartPair
  onClose: () => void
}) {
  const live = 'seats' in table
  const host = live && isHost(table)
  const away = live ? awayPlayers(table) : []
  const name = live ? hostName(table) : table.host
  const [seat, setSeat] = useState<number>()
  const [step, setStep] = useState<PairProgress | 'camera' | 'denied' | 'preparing'>()
  const attempt = useRef<ReturnType<StartPair>>(undefined)
  const player = away.find((p) => p.seat === seat)
  useEffect(() => () => attempt.current?.close(), [])
  useEffect(() => {
    if (host && seat && !player) {
      onClose()
    }
  }, [host, seat, player, onClose])

  function begin(number: number) {
    setSeat(number)
    setStep(host ? 'preparing' : 'camera')
    attempt.current = pair(number, table.game, setStep)
    if (!attempt.current) {
      setStep('failed')
    }
  }
  function fail() {
    attempt.current?.close()
    setStep('failed')
  }

  return (
    <Modal open title="Forge Nearby" maxWidth="420px" zIndex={1000} onClose={onClose}>
      {step === 'camera' ? (
        <InviteCamera
          scan={(text) => attempt.current?.scan(text)}
          onClose={onClose}
          onFailure={() => {
            attempt.current?.close()
            setStep('denied')
          }}
        />
      ) : (
        <div className={styles.body}>
          {!step ? (
            <>
              <p>
                On the same Wi-Fi? Scan each other’s screens to reconnect directly and keep playing.
              </p>
              <p className={styles.note}>
                The two devices may share their network addresses. Only pair with someone you trust.
              </p>
              {host ? (
                away.map((p) => (
                  <Button key={p.seat} onClick={() => begin(p.seat)}>
                    Show code for {p.name}
                  </Button>
                ))
              ) : (
                <Button onClick={() => begin(live ? table.you : table.seat)}>Scan host code</Button>
              )}
            </>
          ) : Array.isArray(step) ? (
            <>
              <p>
                {host
                  ? `Have ${player?.name} scan this code in Forge Nearby.`
                  : `Show this reply to ${name}. Keep it open until you reconnect.`}
              </p>
              <RotatingCode frames={step} fail={fail} />
              {host && <Button onClick={() => setStep('camera')}>Scan reply</Button>}
            </>
          ) : step === 'failed' || step === 'denied' ? (
            <>
              <p role="alert">
                {step === 'denied'
                  ? 'Camera unavailable. Allow camera access to scan a code.'
                  : 'Couldn’t reconnect. Check the Wi-Fi and start again with a fresh code for your seat.'}
              </p>
              <Button
                onClick={() => {
                  setSeat(undefined)
                  setStep(undefined)
                }}
              >
                Try again
              </Button>
            </>
          ) : (
            <p role="status">{step === 'connecting' ? 'Connecting…' : 'Preparing your code…'}</p>
          )}
        </div>
      )}
    </Modal>
  )
}

function RotatingCode({ frames, fail }: { frames: string[]; fail: () => void }) {
  const [image, setImage] = useState<string>()
  const onFailure = useRef(fail)
  useEffect(() => {
    let active = true
    let timer: ReturnType<typeof setInterval> | undefined
    async function draw() {
      const { default: qr } = await import('qrcode')
      const images = await Promise.all(
        frames.map((text) =>
          qr.toDataURL(text, { width: 560, margin: 4, errorCorrectionLevel: 'M' }),
        ),
      )
      if (active) {
        let i = 0
        setImage(images[i])
        if (images.length > 1) {
          timer = setInterval(() => setImage(images[++i % images.length]), 850)
        }
      }
    }
    void draw().catch(() => {
      if (active) {
        onFailure.current()
      }
    })
    return () => {
      active = false
      clearInterval(timer)
    }
  }, [frames])
  return image ? (
    <img className={styles.code} src={image} alt="Forge Nearby reconnect code" />
  ) : (
    <p role="status">Preparing your code…</p>
  )
}
