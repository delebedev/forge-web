# Add Forge to the Home Screen

This folder helps players install Forge from Safari on iOS. It has no service worker or offline cache.

**Start with [install.ts](install.ts).** `installPolicy` sets the turn threshold, where the suggestion can appear and how often. `qualifiesForInstall` also counts every playable puzzle and every finished game, win or loss.

- [The suggestion](InstallSuggestion.tsx) waits until the player leaves the board. Resume gets priority. Showing the suggestion once or opening the guide from More or four-player Commander setup stops future reminders.
- [The guide](InstallGuide.tsx) explains Safari’s steps. Opening it prepares the portrait launch image. Guest saves can stay in Safari.
- [Home routing](../home.ts) opens Play when the installed app launches at `/`.
