# Ratatouille server

Runs rooms, votes, four maps, six game modes, the owner's office, bottle caps, cosmetics, cheese bites and gates for the game.

It also keeps the older relay running for games made before it: they use the plain address,
Ratatouille uses the address plus `/ratatouille`. Neither notices the other.

## Render

Render builds it from the Dockerfile every time this repository changes. Open the address in a
browser to check: it should say `"game":"Ratatouille"`.

Recommended once: under Environment add `SAVE_SECRET` with a long random value and keep it private.
It signs everyone's saves. Set it early, because changing it makes everybody start over.

## Giving players items and bottle caps

Open `gifts.txt` here on GitHub, press the pencil, add lines, press Commit changes. Render restarts the
server with the new list in a couple of minutes and everyone's game reconnects by itself.

    1234567 owner
    1234567 youtuber
    1234567 money 5000

The number is the player's own 7 digit ID, from the TV under Privacy. Special items: youtuber, tiktok,
camera, moderator, owner. Any shop item works too, by its name. Lines with mistakes are skipped and
explained in the server's log. Keep this repository private so nobody can read other players' IDs.
IDs depend on `SAVE_SECRET` too: changing it gives everybody a new one.

## The owner's office

The `owner` line in `gifts.txt` also makes that player the owner: they can open the office door and use the
KICK hammer. `moderator` can open the door, and nothing more. The server checks every one of these itself,
so a changed copy of the game can't use them. Kicks are written in the server's log.

## Good to know

- The free plan sleeps after 15 minutes without players and takes about a minute to wake up.
  The TV says WAKING UP THE SERVER while that happens.
- Reports from the leaderboard show up in the server's log, starting with REPORT.
- `npm test` plays whole rounds with pretend rats.
- `node test/bots.js ws://127.0.0.1:10000/ratatouille 3` adds three pretend rats to a public room.
- items.json has to be the same as items/items.json in the game.
