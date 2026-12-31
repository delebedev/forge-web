import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { Button } from '@shared/ui/Button'
import { pastedTableInvite } from './paste-invite'
import styles from './OpenTableInvite.module.css'

export function InviteCamera({
  onJoin,
  onClose,
  onFailure,
}: {
  onJoin: (path: string) => void
  onClose: () => void
  onFailure: () => void
}) {
  const preview = useRef<HTMLVideoElement>(null)
  const [hint, setHint] = useState('Allow camera access to scan the invite.')
  const join = useEffectEvent(onJoin)
  const dismiss = useEffectEvent(onClose)
  const failed = useEffectEvent(onFailure)

  useEffect(() => {
    const video = preview.current!
    let active = true
    let stream: MediaStream | undefined
    let timer: ReturnType<typeof setTimeout> | undefined

    function stop() {
      active = false
      clearTimeout(timer)
      stream?.getTracks().forEach((track) => track.stop())
      video.srcObject = null
    }
    function unavailable() {
      if (!active) {
        return
      }
      stop()
      failed()
    }
    function hide() {
      if (!active) {
        return
      }
      stop()
      dismiss()
    }
    function visibility() {
      if (document.hidden) {
        hide()
      }
    }

    async function start() {
      const { default: decode } = await import('jsqr')
      if (!active) {
        return
      }
      const canvas = document.createElement('canvas')
      const context = canvas.getContext('2d', { willReadFrequently: true })
      if (!context) {
        return unavailable()
      }

      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
        audio: false,
      })
      // The player can dismiss the scanner while a permission prompt is open.
      if (!active) {
        return stop()
      }
      for (const track of stream.getVideoTracks()) {
        track.onended = unavailable
      }
      video.srcObject = stream
      await video.play()
      if (!active) {
        return
      }
      setHint('Point your camera at the host’s QR code.')

      const read = () => {
        if (!active) {
          return
        }
        try {
          if (video.readyState >= 2 && video.videoWidth && video.videoHeight) {
            const pixels = previewPixels(video, context)
            const code = decode(pixels.data, pixels.width, pixels.height, {
              inversionAttempts: 'dontInvert',
            })
            if (code) {
              const target = pastedTableInvite(code.data, location.origin)
              if (target) {
                hide()
                join(target)
                return
              }
              setHint('Scan a Forge invite from this site.')
            }
          }
          timer = setTimeout(read, 160)
        } catch {
          unavailable()
        }
      }
      read()
    }

    window.addEventListener('pagehide', hide)
    document.addEventListener('visibilitychange', visibility)
    if (document.hidden) {
      hide()
    } else {
      void start().catch(unavailable)
    }
    return () => {
      window.removeEventListener('pagehide', hide)
      document.removeEventListener('visibilitychange', visibility)
      stop()
    }
  }, [])

  return (
    <div className={styles.scanner}>
      <div className={styles.frame}>
        <video ref={preview} muted playsInline aria-label="Camera preview" />
      </div>
      <p role="status">{hint}</p>
      <Button variant="secondary" onClick={onClose}>
        Paste link instead
      </Button>
    </div>
  )
}

// Decode the same centered square that the player sees, even on a landscape camera.
function previewPixels(video: HTMLVideoElement, context: CanvasRenderingContext2D) {
  const { videoWidth, videoHeight } = video
  const side = Math.min(videoWidth, videoHeight)
  const size = Math.min(640, side)
  const { canvas } = context
  if (canvas.width !== size || canvas.height !== size) {
    canvas.width = canvas.height = size
  }
  const x = (videoWidth - side) / 2
  const y = (videoHeight - side) / 2
  context.drawImage(video, x, y, side, side, 0, 0, size, size)
  return context.getImageData(0, 0, size, size)
}
