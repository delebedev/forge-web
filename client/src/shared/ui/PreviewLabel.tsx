import styles from './PreviewLabel.module.css'

export function PreviewLabel({ children }: { children: string }) {
  return (
    <span className={styles.label}>
      {children} <span className={styles.badge}>Preview</span>
    </span>
  )
}
