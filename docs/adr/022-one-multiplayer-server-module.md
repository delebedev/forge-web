# 022. Put private tables and draft pods behind one server interface

Status: accepted

## Context

Private tables and shared draft pods use the same browser session, socket limits
and restart file. A pod reserves ordinary tables for games between its players.
The server entry points had to know which relay received a connection, where to
count running draft games and when the old server had finished writing replays.

## Decision

[The multiplayer module](../../server/multiplayer/index.ts) supplies Bun route and
socket options, reports running draft games and owns the handover. Its table and
pod implementations own their respective participants. They share access
rules and persist through the same `tables.json` format.

The app supplies product routes and the signed-in player lookup. The process
closes replay storage before asking multiplayer to stop. Multiplayer saves
both relays, captures pod stages and stops tables before pods so a pod page can
see its game end before its own connection pauses. The process starts archiving
after multiplayer reports the handover complete or the wait expires, with the
same wait when multiplayer is disabled.

## Alternatives and consequences

Moving files alone would leave the app responsible for dispatch and the process
responsible for handover timing. Registering table and pod relays separately
would require a shared coordinator for session access, reserved tables and
restart order. One module keeps those dependencies together at the cost of
adapting the app's HTTP routes and Bun's socket handlers in the same entry point.
