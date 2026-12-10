import { SelectField } from '@shared/ui/Field'
import type { DecklistCheck, DecklistCheckState } from './decklist-check'
import { commanderCandidates } from './parse-decklist'

/** Picks a checked list's commander, and a second one once the first is chosen. */
export function CommanderChoice({
  label,
  state,
  check,
}: {
  label: string
  state: DecklistCheckState
  check: DecklistCheck
}) {
  const { commanderIndex, partnerIndex, checking } = state
  const options = commanderCandidates(state.deck?.mainboard ?? [])
  return (
    <>
      <label>
        {label}
        <SelectField
          disabled={checking}
          value={commanderIndex}
          onChange={(e) => check.setCommander(e.target.value)}
        >
          <option value="">No commander</option>
          {options.map(({ card, index }) => (
            <option key={`${card.grpId}-${index}`} value={index}>
              {card.card.name}
            </option>
          ))}
        </SelectField>
      </label>
      {commanderIndex !== '' && (
        <label>
          Second commander (optional)
          <SelectField
            disabled={checking}
            value={partnerIndex}
            onChange={(e) => check.setPartner(e.target.value)}
          >
            <option value="">No second commander</option>
            {options.map(({ card, index }) =>
              index === Number(commanderIndex) ? null : (
                <option key={`${card.grpId}-${index}`} value={index}>
                  {card.card.name}
                </option>
              ),
            )}
          </SelectField>
          Choose a compatible Partner, Background, or Doctor's companion.
        </label>
      )}
    </>
  )
}
