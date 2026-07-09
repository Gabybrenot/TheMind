# The Mind

Two ways to play:
- **Web client** (recommended): in a browser, drag-and-drop with mouse or
  touch, built-in chat. This is the one to use for playing with friends
  over a link.
- **Desktop client** (`mind_client.py`, Pygame): a native window, useful
  for testing locally without a browser.

Both connect to the same server and can coexist in the same game.

## Requirements

Python 3.9 or newer.

## Installation

```
git clone https://github.com/Gabybrenot/TheMind.git
cd TheMind
pip install -r requirements.txt
```

`requirements.txt` installs `aiohttp` (required, for the server) plus
`pygame` and `websockets` (only needed if you plan to run the desktop
client `mind_client.py`).

## Starting a game

**1. Start the server** (do this once per host machine, keep the terminal
   open for the whole game):

```
python3 mind_server.py
```

You should see:

```
The Mind server at http://0.0.0.0:8765/  (Ctrl+C to stop)
```

**2. Join the game**, locally on the same machine or the same network:

```
http://localhost:8765/
```

Each person opens this link in their browser, enters their name, and
joins the waiting room. Once at least 2 players are present, anyone can
start the game.

**3. Stop the server**: `Ctrl+C` in the terminal that launched it. Nothing
keeps running in the background afterward.

The port is hardcoded to `8765` (`mind_server.py`, `PORT` variable).

### Playing with friends outside your network

The server is only reachable on your local network by default. To open
the game to the outside (the Internet), use a tunnel such as
[ngrok](https://ngrok.com):

```
ngrok http 8765
```

Then send the generated public link (`https://....ngrok-free.dev`) — it
changes every time ngrok is restarted.

### Desktop client (optional)

```
python3 mind_client.py [server_address] [name]
```

With no arguments, it connects to `localhost` and asks for your name on
the command line.

## Features

- Real-time drag-and-drop, with sideways movement visible to other
  players too (not just "moving forward/backward").
- Other players' hands are materialized (individual card backs), not
  just a counter.
- Adjustable game settings in the lobby (starting lives, number of cards
  at level 1).
- 3-2-1 countdown at the start of every level, cards already visible
  during the countdown.
- Sort your hand ascending/descending.
- Sidebar chat, available from the lobby through to the end of the game.
- On defeat: the game freezes, remaining hands are revealed (with the
  card closest to the one played too early highlighted), the time
  between the last two cards played is shown, then a vote decides who's
  to blame — their shame score (🙈, persistent across games) goes up by
  one.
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
  game.js              Web client logic (Canvas rendering, networking)
  style.css            Styling
requirements.txt      Python dependencies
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
