# 025. Release a risky feature to a share of browsers first

Status: accepted

## Context

A release reaches everyone at once, and going back means undoing the release with
all else in it. An open tab keeps its version until it moves to another page or
starts a game. A feature that can break games needs a slower way in and a quick
way out, on any page of the site and not only in a game.

## Decision

A **gate** in the code names one feature. `/switches.json`, which no release
writes, says which share of browsers has it. [Feature gates](../feature-gates.md)
is the guide: when a page asks, every fallback, what we record and the commands.

- **For releasing safely only.** A gate does not test which version is better.
- **The code is the upper limit.** It says which gates exist and which browsers may
  have one. The file can give a feature to fewer browsers, never to more. Whatever
  is unknown is off.
- **The browser picks itself.** A hash of the gate's name and the browser's random
  id gives a number from 0 to 99; below the share is on. A larger share only adds
  browsers, and gates pick independently of each other.
- **A page answers once, at its first draw, and keeps the answer.** It asks for the
  file as it starts and never waits for it to draw. Too late, it uses the last answer
  this browser got; without one, the gate is off.
- **Only a stop reaches an open page.** `"off"` in the file is a stop. It beats
  everything, also a person's own setting, and takes effect at the next move to
  another page or the next game start, never on what is on screen. A page asks for
  it again only while one of its gates is on.
- **A game keeps the answer it started with.** The page that runs the game decides:
  at a friends' table the host's.
- **Gates are temporary.** Each has a date by which it goes, with the losing side of
  the code. After it, a unit test fails every pull request until the gate goes or the
  date moves.
- **The visit count stays as it is.** `visit-start` measures returning players and is
  sent before a page has its answers. The answer goes on the later event where people
  meet the feature.

## Alternatives and consequences

- **Waiting for the file before the first draw** makes every visit slower for a
  feature that few have.
- **Putting the answer into the page on the server** would serve a first visit
  without a race, but pages are static files that the proxy serves. Slow first
  visits go without the feature and are recorded as `late`, apart from `off`. This
  is one reason a gate cannot compare two versions among newcomers.
- **Following every change of the file on open pages** would change a page under
  the player's hands and mix both answers in one visit.
- **A stop at once, also in a running game,** would need each feature to be
  removable halfway, which is riskier than letting the game end.
- **A share per account** would leave out guests, who are most players. One person
  with two browsers may get two answers.
- **A salt to pick other browsers** is left out: a new gate name does it, and also
  keeps old tabs off a version that was fixed.
- **A share per release, automatic stops, gates that depend on each other, an admin
  page or an outside service** are left out until a feature needs them.
- **Sending `visit-start` later, with the answer,** would shift our main count for the
  sake of a gate. Sending it with `late` each time would say nothing.
- **A daily check of the dates outside the code** needs somebody to read it. The test
  costs an urgent fix one line, to move the date. It does not run on `main`, where a
  release needs a green run and a day that passes must not stop one.
- **Deciding on our server** is not needed: the server only checks and logs the
  answer that a game's health message brings.

A browser that is offline, or that cannot reach the site, does not hear a stop
until it is back. A browser that blocks storage is always off, since its id, and so
its pick, would change with each page load.
