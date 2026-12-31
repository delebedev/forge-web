# Observability

- A tracking failure never interrupts signing in, deck editing or a match action.
- Never send profile fields, email addresses or IP addresses. Custom events carry no deck names either.
- Every change of session (restore, login, guest, logout, another account) updates the analytics identity in the auth store.
- Session replay, off now, reads the page: keep email addresses, login codes and other credentials out of text and attributes other than inputs.
- Change the version marker on the tracker's address in `client/index.html` when Umami upgrades, and the one on `analytics-filter.js` whenever that filter changes.
- If session replay is on, check after an Umami upgrade that nothing is sent from a game.
