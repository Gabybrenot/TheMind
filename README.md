# MINDZE

A cooperative card game for 2 to 8 players inspired by The Mind, on a phone or a computer, right
in the browser. Your friends have nothing to install: you send them a link.

## Playing with friends

1. Open the game, enter your name, and press **Create a game**.
2. Send the link shown in the waiting room, or have your friends scan the QR
   code.
3. Once everyone is in the list, anyone can press **Start**.

Each link leads to its own room, so several groups can play at once. The same
link works again next time: you can keep one for your group, and even choose
its name (letters and digits, 12 at most), for example `/?room=FRIENDS`.
Anyone who has the link can join.

If a phone locks or the page reloads, the player gets their seat and cards
back. A seat is kept for 2 minutes during a game and 10 minutes in the
waiting room.

## Put the game online (once)

The game needs a server that stays reachable. [Render](https://render.com)
hosts it for free, from this repository:

1. Press the button below and sign in with GitHub.

   [![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/Gabybrenot/TheMind)

2. Confirm. The settings come from `render.yaml`, on the free plan.
3. When the deployment is finished, Render shows the address of the game
   (`https://....onrender.com`). That address doesn't change.

Limits of the free plan: after 15 minutes without players the server goes to
sleep, and the next visit takes about a minute to load. Shame scores are
erased whenever it sleeps or restarts.

## Running it on your own computer

Python 3.9 or newer.

```
git clone https://github.com/Gabybrenot/TheMind.git
cd TheMind
pip install -r requirements.txt
python3 mind_server.py
```

The terminal shows two addresses: one for this computer, one for phones and
computers on the same Wi-Fi. `Ctrl+C` stops the server. Set the `PORT`
environment variable to use a port other than `8765`.

To open this local server to the Internet temporarily, use a tunnel such as
[ngrok](https://ngrok.com) (`ngrok http 8765`), open the public address it
gives, and create the game from there.

### Desktop client (optional)

A native window (Pygame) that can join the same games as the browser. It
doesn't take its seat back after losing the connection.

```
pip install -r requirements-desktop.txt
python3 mind_client.py [server_address or "game link"] [name]
```

With no arguments, it connects to `localhost` and asks for your name on
the command line.

## Features

- The table seen from your own chair, with the other players sitting around
  it, very focused.
- Choose your animal in the waiting room (12 of them, one per player).
- The distance between a pushed card and the pile is exactly the same on
  every screen, whatever its size: the server relays positions on the table,
  not pixels. Rings on the table help to judge it, and the center lights up
  when a card is close enough to be played.
- Chat messages show up in speech bubbles.
- Real-time drag-and-drop, with sideways movement visible to other
  players too (not just "moving forward/backward").
- Other players' hands are materialized (individual card backs), not
  just a counter.
- Adjustable game settings in the lobby (starting lives, number of cards
  at level 1).
- 3-2-1 countdown at the start of every level, cards already visible
  during the countdown.
- Sort your hand ascending/descending.
- Chat (a column on computers, a button on phones), available from the lobby through to the end of the game.
- On defeat: the losing card lands, the table freezes for a moment, then
  the vote opens with everything needed to judge: who played what, after
  which card and how many seconds, who had the right card, and whether it
  was on the table and how close to the center (0% at the edge, 100% at
  the center). The most voted player's shame score (🙈, persistent across
  games) goes up by one. A blank vote says it's nobody's fault, and wins
  ties.
- "Play again" button at the end of a game: back to the lobby without
  restarting the server.

## Project structure

```
mind_server.py       Authoritative server (aiohttp): serves the web
                      client and handles all game logic (rules, votes,
                      shame score persisted in shame_scores.json)
mind_client.py        Desktop Pygame client (optional)
web/
  index.html          Web client page
  game.js              Web client logic (networking, screens, your hand)
  table.js             The 3D table and the players around it (Canvas)
  art.js               Drawings: colors, logo, cards, animals
  fonts/               Bricolage Grotesque font (SIL Open Font License)
  style.css            Styling
requirements.txt      Server dependencies
requirements-desktop.txt  Desktop client dependencies
render.yaml           Free hosting settings (Render)
tests/                Server tests: python3 -m unittest discover tests
card_push_prototype.py  Original prototype (standalone card-push
                      mechanic, no networking) - kept for reference
```

## Modifying the project

The server and the web client speak a simple JSON protocol over
WebSocket (`/ws`) — every message type is visible directly in
`mind_server.py` (send/receive side) and `web/game.js` (the
`handleMessage` function). No build step, no frontend dependencies —
`web/game.js` is plain JavaScript loaded directly by the browser, so any
change is visible on page reload (no need to restart the server, unless
you touch `mind_server.py`).

Suggested workflow for proposing a change:

```
git checkout -b my-change
# ... make changes ...
git add -A
git commit -m "Description of the change"
git push -u origin my-change
```

Then open a Pull Request on GitHub.
