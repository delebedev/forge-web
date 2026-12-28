# 016. One draft pod can play at several tables

Status: Accepted. Extends [private Limited](014-private-limited.md).

## Context

Two to eight friends want to pass the same boosters, build privately and switch
opponents after a game. A Limited table has two seats and ends when its host
leaves. A draft needs all eight seats to keep their identities across games.

## Decision

One invite opens a pod. The host assigns people and bots to any seats before
opening three rounds of boosters. A worker in the host browser runs one Forge
draft. Each person picks from their current pack. Once everyone with a pack
has chosen, Forge resolves the picks in seat order, picks for bots and passes
the packs. A slow or disconnected player holds up the next pass.

The Bun relay binds connections to seats. It keeps the latest host checkpoint
in memory, including choices made before a pass. The host publishes private
views and acknowledges picks only after the relay accepts the checkpoint.
A returning guest gets their own pack and pool. The returning host restores
the draft from the same build, catalog, seed, seats and choices.

Each pair plays at an ordinary [private table](010-invite-only-tables.md).
Keep the pod connected while games run. Returning players keep their builds
and can challenge someone else. Solo records stay separate.

## Consequences

Friends trust the host with hidden cards. Running Forge on a server would
remove that trust and allow host migration at the cost of operating a second
engine runtime. The relay can read the checkpoint. Keep it out of logs and
discard it with the pod. A server restart or losing the host for more than
60 seconds ends the pod. Games retain their own recovery rules.
