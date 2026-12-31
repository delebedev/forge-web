# Add Forge to the Home Screen

This folder helps players install Forge from Safari on iOS and Chrome on Android. An installed app can launch without a connection after the player prepares Forge Nearby.

**Start with [install.ts](install.ts).** `installPolicy` sets the turn threshold, where the suggestion can appear and how often. `qualifiesForInstall` also counts every playable puzzle and every finished game, win or loss.

- [The suggestion](InstallSuggestion.tsx) waits until the player leaves the board. Resume gets priority. Showing the suggestion once or opening the guide from More or four-player Commander setup stops future reminders.
- [The install action](InstallGuide.tsx) opens Chrome’s confirmation when available. The guide gives the browser menu steps. On iOS it explains Safari’s steps and prepares the portrait launch image. Guest saves can stay in Safari.
- [Home routing](../home.ts) opens Play when the installed app launches at `/`.

[Offline preparation](nearby-offline.ts) saves the public app shell and engine files in this browser. Preparing again replaces the previous kit once the download completes. Prepare in the browser or installed app that will host or join.
The download covers the play and table pages, scripts, styles, web fonts, the current engine's
startup files and card index. Account data, card art and API responses stay out of the cache.
Private table saves and seat tickets remain in their existing browser storage.

Navigation and the engine release check try the network first, with a five-second timeout.
Only the prepared build's immutable files are read from the cache first. A browser can evict
these files. While online, Play with a friend compares the saved shell and engine with
the published versions and offers a refresh if either changed. Refresh both devices before travelling. Reopening a game
from another engine build may require the service to locate that earlier release.
