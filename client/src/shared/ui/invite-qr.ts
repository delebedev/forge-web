import QRCode from 'qrcode'

const ivory = '#fff2e7'
const ink = '#241729'
const plum = '#482d47'
const clay = '#eb947c'
const quiet = 4

// Same mark as Forge Web's public forge.svg.
const frame = 'M16 1 30 9v18l-14 8L2 27V9Zm0 7-8 5v10l8 5 8-5V13Z'
const spark = 'm12 13 9 0-5 7h5L11 29l4-11h-3Z'

function forgeMark(x: number, y: number, size: number): string {
  const iconWidth = size * 0.64
  const iconHeight = (iconWidth * 36) / 32
  return `<rect x="${x}" y="${y}" width="${size}" height="${size}" rx="1.1" fill="#ffe4d4"/><svg x="${x + (size - iconWidth) / 2}" y="${y + (size - iconHeight) / 2}" width="${iconWidth}" height="${iconHeight}" viewBox="0 0 32 36" fill="${clay}"><path d="${frame}"/><path d="${spark}"/></svg>`
}

function finder(x: number, y: number): string {
  return `<g transform="translate(${x} ${y})"><rect width="7" height="7" rx="1.25" fill="${ink}"/><rect x="1" y="1" width="5" height="5" rx=".82" fill="${ivory}"/><rect x="2" y="2" width="3" height="3" rx=".68" fill="${plum}"/></g>`
}

function styledInvite(text: string): string {
  const { modules } = QRCode.create(text, { errorCorrectionLevel: 'H' })
  const { size } = modules
  if (size > 57) {
    throw new RangeError('Invite too dense for styling')
  }
  const center = Math.floor(size / 2)
  const badgeStart = center - 2
  const badgeEnd = center + 2
  let centerIsFree = true
  for (let row = badgeStart; row <= badgeEnd; row++) {
    for (let col = badgeStart; col <= badgeEnd; col++) {
      if (modules.isReserved(row, col)) {
        centerIsFree = false
      }
    }
  }

  // Some QR versions put an alignment pattern in the middle. In those versions
  // the badge goes below the full quiet zone, centred on the ivory card.
  const footer = centerIsFree ? 0 : 6
  const total = size + 2 * quiet + footer
  const left = quiet + footer / 2
  let functions = ''
  let data = ''
  for (let row = 0; row < size; row++) {
    for (let col = 0; col < size; col++) {
      if (!modules.get(row, col)) {
        continue
      }
      const inFinder = (row < 7 && (col < 7 || col >= size - 7)) || (col < 7 && row >= size - 7)
      const underBadge =
        centerIsFree && row >= badgeStart && row <= badgeEnd && col >= badgeStart && col <= badgeEnd
      if (inFinder || underBadge) {
        continue
      }
      if (modules.isReserved(row, col)) {
        functions += `M${col} ${row}h1v1h-1z`
      } else {
        data += `M${col + 0.2} ${row}h.6q.2 0 .2 .2v.6q0 .2 -.2 .2h-.6q-.2 0 -.2 -.2v-.6q0 -.2 .2 -.2z`
      }
    }
  }

  const emblem = centerIsFree
    ? forgeMark(left + badgeStart, quiet + badgeStart, 5)
    : forgeMark((total - 4.6) / 2, size + 2 * quiet + 0.2, 4.6)
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" width="600" height="600"><rect width="${total}" height="${total}" fill="${ivory}"/><g transform="translate(${left} ${quiet})" fill="${ink}"><path d="${functions}"/><path d="${data}"/>${finder(0, 0)}${finder(size - 7, 0)}${finder(0, size - 7)}</g>${emblem}</svg>`
  return `data:image/svg+xml,${encodeURIComponent(svg)}`
}

export async function inviteQr(text: string): Promise<string> {
  try {
    return styledInvite(text)
  } catch {
    return QRCode.toDataURL(text, {
      width: 600,
      margin: quiet,
      errorCorrectionLevel: 'M',
      color: { dark: ink, light: ivory },
    })
  }
}
