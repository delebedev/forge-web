import { Button } from './Button'
import { Modal } from './Modal'
import styles from './ConfirmDialog.module.css'

export function ConfirmDialog({
  title,
  text,
  cancel,
  confirm,
  disabled,
  onClose,
  onConfirm,
}: {
  title: string
  text: string
  cancel: string
  confirm: string
  disabled?: boolean
  onClose: () => void
  onConfirm: () => void
}) {
  return (
    <Modal open title={title} onClose={onClose} maxWidth="460px" zIndex={500}>
      <div className={styles.dialog}>
        <p>{text}</p>
        <div className={styles.actions}>
          <Button variant="secondary" onClick={onClose}>
            {cancel}
          </Button>
          <Button disabled={disabled} onClick={onConfirm}>
            {confirm}
          </Button>
        </div>
      </div>
    </Modal>
  )
}
