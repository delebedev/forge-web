import { useState, type ReactNode } from 'react'
import type { DraftPackSets } from '@shared/api/course-records'
import type { SealedSet } from '@shared/api/contracts'
import { Button } from '@shared/ui/Button'
import { TextField } from '@shared/ui/Field'
import { Modal } from '@shared/ui/Modal'
import { setArt } from './draft-art'
import styles from './SetPicker.module.css'
import 'keyrune/css/keyrune.css'

export function matchingSets(sets: SealedSet[], search: string) {
  const query = search.trim().toLowerCase()
  return sets.filter((set) =>
    [set.name, set.code, set.date?.slice(0, 4), ...(set.mechanics ?? [])].some((value) =>
      value?.toLowerCase().includes(query),
    ),
  )
}

const PACK_LABELS = ['Pack A', 'Pack B', 'Pack C']

function SetSymbol({ code }: { code: string }) {
  return <i aria-hidden="true" className={'ss ss-' + code.toLowerCase()} />
}

export function SetPicker({
  sets,
  selectedCode,
  unfinished = [],
  loading = false,
  draftPacks,
  onSelect,
  children,
}: {
  sets: SealedSet[]
  selectedCode: string
  unfinished?: string[]
  loading?: boolean
  draftPacks?: DraftPackSets
  onSelect: (code: string, slot?: number) => void
  children?: ReactNode
}) {
  const [search, setSearch] = useState('')
  const [slot, setSlot] = useState<number>()
  const [open, setOpen] = useState(false)
  const [customizing, setCustomizing] = useState(false)
  const showPacks = draftPacks && (customizing || draftPacks.some((code) => code !== selectedCode))
  const pickerCode = slot === undefined ? selectedCode : (draftPacks?.[slot] ?? selectedCode)
  function openPicker(index?: number) {
    setSearch('')
    setSlot(index)
    setOpen(true)
  }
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
        {selected && (
          <div className={styles.copy}>
            <div className={styles.eyebrow}>
              <SetSymbol code={selected.code} /> {selected.code}
              <span>{selected.date?.slice(0, 4)}</span>
              {selected.cardCount && <span>{selected.cardCount} cards</span>}
              {!showPacks && selected.packSize && <span>{selected.packSize} per pack</span>}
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
          {!showPacks && (
            <Button variant="secondary" onClick={() => openPicker()}>
              Change set
            </Button>
          )}
          {draftPacks && (
            <Button
              variant="secondary"
              onClick={() => {
                if (showPacks) {
                  onSelect(selectedCode)
                }
                setCustomizing(!showPacks)
              }}
            >
              {showPacks ? 'Use one set' : 'Customize packs'}
            </Button>
          )}
        </div>
      </div>
      {showPacks && (
        <div className={styles.packChoices} role="group" aria-label="Draft boosters">
          {draftPacks.map((code, index) => {
            const set = sets.find((option) => option.code === code)
            return (
              <Button key={index} variant="secondary" onClick={() => openPicker(index)}>
                <span>
                  {PACK_LABELS[index]}
                  {!!set?.packSize && ` · ${set.packSize} cards`}
                </span>
                <strong>{set?.name ?? code}</strong>
              </Button>
            )
          })}
        </div>
      )}
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={slot === undefined ? 'Choose a set' : `Choose a set for ${PACK_LABELS[slot]}`}
        maxWidth="760px"
      >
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
                    aria-pressed={set.code === pickerCode}
                    onClick={() => {
                      if (slot === undefined) {
                        onSelect(set.code)
                      } else {
                        onSelect(set.code, slot)
                      }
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
