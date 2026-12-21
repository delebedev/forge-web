/**
 * The words for a cast offered while an effect resolves. Passing gives the cast up, so the
 * decline names that instead of reading as an ordinary Resolve.
 */
export function freeCastOffer(names: string[]) {
  const single = names.length === 1
  return {
    single,
    title: single
      ? 'Cast ' + names[0] + ' without paying its mana cost?'
      : 'Cast a card without paying its mana cost?',
    detail: single
      ? 'It costs no mana. Don’t cast it and this chance is gone.'
      : 'Tap a highlighted card to cast it. Don’t cast and this chance is gone.',
    accept: 'Cast',
    decline: 'Don’t cast',
  }
}
