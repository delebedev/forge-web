import { useState, type ReactNode } from 'react'
import type { SealedSet } from '@shared/api/contracts'
import { Button } from '@shared/ui/Button'
import { TextField } from '@shared/ui/Field'
import { Modal } from '@shared/ui/Modal'
import styles from './SetPicker.module.css'
import 'keyrune/css/keyrune.css'

const featured = ['NEO', 'ISD', 'RAV']
export function setArt(code: string) {
  return featured.includes(code) ? 'url(/draft/' + code.toLowerCase() + '.webp)' : undefined
}

export function matchingSets(sets: SealedSet[], search: string) {
  const query = search.trim().toLowerCase()
  return sets.filter((set) =>
    [set.name, set.code, set.date?.slice(0, 4), ...(set.mechanics ?? [])].some((value) =>
      value?.toLowerCase().includes(query),
    ),
  )
}

function SetSymbol({ code }: { code: string }) {
  return <i aria-hidden="true" className={'ss ss-' + code.toLowerCase()} />
}

export function SetPicker({
  sets,
  selectedCode,
  unfinished = [],
  loading = false,
  onSelect,
  children,
}: {
  sets: SealedSet[]
  selectedCode: string
  unfinished?: string[]
  loading?: boolean
  onSelect: (code: string) => void
  children?: ReactNode
}) {
  const [search, setSearch] = useState('')
  const [open, setOpen] = useState(false)
  const selected = sets.find((set) => set.code === selectedCode)
  const matches = matchingSets(sets, search)
  const resume = matches.filter((set) => unfinished.includes(set.code))
  const filtered = [...resume, ...matches.filter((set) => !unfinished.includes(set.code))]
  if (loading) {
    return <p role="status">Loading sets…</p>
  }
  const art = setArt(selectedCode)
  return (
    <div>
      <div className={styles.selection} style={{ backgroundImage: art }}>
        {!art && (
          <div className={styles.watermark}>
            <SetSymbol code={selectedCode} />
          </div>
        )}
        {selected && (
          <div className={styles.copy}>
            <div className={styles.eyebrow}>
              <SetSymbol code={selected.code} /> {selected.code}
              <span>{selected.date?.slice(0, 4)}</span>
              {selected.cardCount && <span>{selected.cardCount} cards</span>}
              {selected.packSize && <span>{selected.packSize} per pack</span>}
            </div>
            <h1>{selected.name}</h1>
            {selected.description && <p>{selected.description}</p>}
            {selected.mechanics && (
              <div className={styles.mechanics}>{selected.mechanics.join('   ·   ')}</div>
            )}
          </div>
        )}
        <div className={styles.actions}>
          {children}
          <Button
            variant="secondary"
            onClick={() => {
              setSearch('')
              setOpen(true)
            }}
          >
            Change set
          </Button>
        </div>
        <div className={styles.featured} aria-label="Featured sets" role="group">
          {featured.map((code) => {
            const set = sets.find((item) => item.code === code)
            return (
              set && (
                <button
                  type="button"
                  key={code}
                  aria-label={set.name}
                  title={set.name}
                  aria-pressed={selectedCode === code}
                  onClick={() => onSelect(code)}
                  style={{ backgroundImage: setArt(code) }}
                >
                  {code}
                </button>
              )
            )
          })}
        </div>
      </div>
      <Modal open={open} onClose={() => setOpen(false)} title="Choose a set" maxWidth="760px">
        <div className={styles.popupContent}>
          <TextField
            aria-label="Search sets"
            placeholder="Search by set, code, year or mechanic"
            value={search}
            onChange={(event) => setSearch(event.currentTarget.value)}
          />
          <div className={styles.results} role="status">
            {filtered.length} of {sets.length} sets
          </div>
          <div className={styles.setList} key={search}>
            {filtered.map((set, i) => {
              const year = i < resume.length ? 'In progress' : set.date?.slice(0, 4)
              return (
                <div key={set.code}>
                  {year &&
                    (i === 0 ||
                      i === resume.length ||
                      (i > resume.length && year !== filtered[i - 1]?.date?.slice(0, 4))) && (
                      <h3>{year}</h3>
                    )}
                  <button
                    className={styles.setRow}
                    type="button"
                    aria-pressed={set.code === selectedCode}
                    onClick={() => {
                      onSelect(set.code)
                      setOpen(false)
                    }}
                  >
                    <SetSymbol code={set.code} />
                    <span>{set.code}</span>
                    <strong>{set.name}</strong>
                    {set.archetypes?.length && <small>Guide</small>}
                    <span>{set.cardCount} cards</span>
                  </button>
                </div>
              )
            })}
            {!filtered.length && <p>No sets match “{search}”</p>}
          </div>
        </div>
      </Modal>
    </div>
  )
}
