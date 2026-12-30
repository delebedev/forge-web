# 023. Send a letter to an account or a browser

Status: accepted

## Context

A letter could only go to an account, but most games need none. A player whose
game broke while signed out could not be told that the fault is fixed. A letter
also waited forever, although its news gets old.

## Decision

A letter has one recipient, an account or a browser, and may expire. Both kinds
share one table, one send call, one inbox and one read call.

- **Who gets it.** The inbox joins the letters of the signed-in account with
  those of the browser asking, in the order they were sent. An account letter
  shows only while that account is signed in. A browser letter shows in that
  browser whoever is signed in, until one of them reads it.
- **What a browser id proves.** Nothing. The page makes it up and sends it, so
  whoever knows an id can read that browser's waiting letters and mark them read.
  They cannot reach a letter to an account, or one that was read. A letter
  therefore never holds a name, an address, a deck or an account.
- **When it expires.** The server decides as it answers the inbox. A letter that
  is already on a board stays there, and opening it still counts. Sending an
  unread letter again sets its expiry anew.
- **What is deleted.** An account's letters go with the account. A letter goes 90
  days after it expired, at the next send; until then an operator can see what
  became of it. A browser whose storage was cleared never comes back, so a letter
  to a browser should have an expiry.

## Alternatives and consequences

- **A second table or route for browsers** would need two inboxes put in one order
  and two sets of rules.
- **One text column for either kind of id** would lose the foreign key that deletes
  letters with their account.
- **Giving a browser's letters to the account at sign-in** would give them to the
  wrong person on a shared computer.
- **An expiry the page checks** depends on the clock of the player's device.

The server cannot tell a mistyped browser id from a real one. Such a letter waits
unseen until it expires.
