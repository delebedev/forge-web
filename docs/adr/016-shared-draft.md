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
the draft from the same seed, seats and choices.

A release can give the returning host another engine. It first replays the
accepted choices. The draft goes on if every player's view matches the digest in
the checkpoint, and ends if one differs. Other packs may change, also one that a
player has passed on and may get back.
A checkpoint without a digest needs the same engine.

Each pair plays at an ordinary [private table](010-invite-only-tables.md).
Keep the pod connected while games run. Returning players keep their builds
and can challenge someone else. Solo records stay separate.

## Consequences

Friends trust the host with hidden cards. Running Forge on a server would
remove that trust and allow host migration at the cost of operating a second
engine runtime. The relay can read the checkpoint. Keep it out of logs and
discard it with the pod. Only a planned stop writes it to disk, for the next server to read and delete.
Losing the host for more than 60 seconds ends the pod during the draft or a game. Before the draft, and after it
while no pair plays, the pod waits 10 minutes.
Games retain their own recovery rules.

A planned server restart pauses a pod [like a table](010-invite-only-tables.md#consequences):
the next server gets its people, picks and decks. A game being played from the pod
ends. Both players return to the pod with their decks and can challenge each
other again. Keeping the game would need the link between it and its pod in the
file too, for a case that is rare and costs one game.
