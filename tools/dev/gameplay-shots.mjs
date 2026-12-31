// Each row names a visible witness for the existing story's intended state.
export const gameplayShots = [
  {
    key: 'opening',
    title: 'Opening hand',
    id: 'decisions--opening-hand',
    witness: '#hand .face:nth-of-type(1)',
    count: 7,
    countSelector: '#hand [data-piece=hand]',
  },
  {
    key: 'crowded',
    title: 'Crowded duel',
    id: 'board--crowded',
    witness: '#stack button',
    count: 6,
  },
  {
    key: 'four-seats',
    title: 'Four seats',
    id: 'touch-actions--four-players',
    witness: '.opponent-field[data-seat-id="4"]',
    count: 3,
    countSelector: '.opponent-field',
  },
  {
    key: 'stack',
    title: 'Spell on the stack',
    id: 'live-board--spell-on-the-stack-leaves-hand-reachable',
    witness: '#stack button[data-card="Llanowar Elves"]',
  },
  {
    key: 'combat',
    title: 'Declare attackers',
    id: 'decisions--combat',
    witness: '#blockers [data-card="Raging Goblin"][aria-pressed=true]',
  },
  {
    key: 'targeting',
    title: 'Choose a target',
    id: 'decisions--targeting',
    witness: '[data-prompt="targets"]',
  },
  {
    key: 'payment',
    title: 'Pay costs',
    id: 'decisions--pay-costs',
    witness: '[data-prompt="payCosts"]',
  },
  {
    key: 'inspection',
    title: 'Inspect an attachment host',
    id: 'objects--attachments',
    open: '[data-piece][data-card^=Ajani]',
    witness: '#inspect[open] [data-reading-size=readable]',
  },
]

export function gameplaySheet(rows, profiles, shots, label) {
  const headers = profiles
    .map(
      ({ name, screen, height }) =>
        `<th scope="col">${name}<small>${screen.width} × ${screen.height}${height === screen.height ? '' : ` · ${height}px usable`}</small></th>`,
    )
    .join('')
  const body = rows
    .map((row) => {
      const cells = shots
        .filter(({ id }) => id === row.id)
        .map(
          (shot) =>
            `<td><a href="${shot.file}"><img src="${shot.file}" alt="${row.title} · ${shot.viewport}"></a>${shot.errors.length ? '<small class="error">State check failed</small>' : ''}</td>`,
        )
        .join('')
      return `<tr><th scope="row" colspan="${profiles.length}">${row.title}</th></tr><tr>${cells}</tr>`
    })
    .join('\n')
  return `<!doctype html><meta charset="utf-8"><title>Gameplay device comparison</title>
<style>
  *{box-sizing:border-box}body{margin:0;background:#171615;color:#efeee8;font:16px/1.4 system-ui}
  main{max-width:1512px;margin:auto;padding:28px}h1{font-size:24px;margin:0 8px 2px}
  p{margin:0 8px 14px;color:#bdb8af}table{width:100%;table-layout:fixed;border-spacing:8px 2px;text-align:left}
  thead th{padding:10px 12px;background:#262421}small{display:block;color:#c7bfb3;font-weight:400}
  tbody th{padding:12px 0 3px;color:#f0b297;font-size:15px}td{vertical-align:top;padding:0}
  img{display:block;width:100%;height:auto;border:1px solid #49433c;border-radius:5px}
  .error{color:#ff9c89}
</style>
<main><h1>Gameplay device comparison</h1><p>${label}</p>
<table><thead><tr>${headers}</tr></thead><tbody>${body}</tbody></table></main>`
}
