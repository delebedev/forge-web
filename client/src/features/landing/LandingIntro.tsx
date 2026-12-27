import type { MouseEventHandler } from 'react'

export function LandingIntro({ follow }: { follow?: MouseEventHandler<HTMLAnchorElement> }) {
  return (
    <p>
      Test your deck against the computer. Play{' '}
      <a href="/about#commander" onClick={follow}>
        four-player Commander
      </a>{' '}
      on desktop. Free, no account needed.
    </p>
  )
}
