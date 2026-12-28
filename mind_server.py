"""
MINDZE - authoritative server + web server (2 to 8 players)

Launch:
    python3 mind_server.py

Open http://localhost:8765/ in a browser to play (web client), or launch
mind_client.py for the Pygame version - both speak the same protocol and
can mix in the same game.

Each game lives in its own room, named in the link (/?room=ABCD). Opening
a link whose room doesn't exist yet creates it, so a link stays valid even
after the server restarts. See README.md to put the server online.
"""

import asyncio
import io
import json
import logging
import math
import os
import random
import re
import secrets
import socket
import time
from pathlib import Path

import segno
from aiohttp import web, WSMsgType

HOST = "0.0.0.0"
PORT = int(os.environ.get("PORT", 8765))  # hosting services impose their own port
WEB_DIR = Path(__file__).parent / "web"
SHAME_FILE = Path(__file__).parent / "shame_scores.json"

MAX_PLAYERS = 8
COUNTDOWN_SECONDS = 3
VOTE_RESULT_DISPLAY_SECONDS = 5
# The last mistake sinks in before the vote opens. The web client announces
# the defeat partway through (DEFEAT_SILENCE_MS in web/game.js).
DEFEAT_PAUSE_SECONDS = 3.5

DEFAULT_ROOM = "MAIN"  # used by clients that don't name a room
MAX_ROOMS = 200
HEARTBEAT_SECONDS = 15
# A phone drops its connection as soon as the browser goes to the background
# (to send the link to a friend, for instance): the seat is kept meanwhile.
LOBBY_GRACE_SECONDS = 600
GAME_GRACE_SECONDS = 120
CLOSE_REPLACED = 4001  # same player connected again from elsewhere

# One per player in a room. The drawings are in web/art.js.
ANIMALS = ["cat", "fox", "bear", "rabbit", "panda", "frog",
           "owl", "koala", "tiger", "raccoon", "penguin", "pig"]
MAX_LATERAL = 480.0  # as far sideways as the hand is from the pile


def load_shame_scores():
    try:
        scores = json.loads(SHAME_FILE.read_text())
    except (OSError, ValueError):
        return {}
    if any(isinstance(v, int) for v in scores.values()):
        # File written before rooms existed: {name: score}
        return {DEFAULT_ROOM: scores}
    return scores


def save_shame_scores(scores):
    try:
        SHAME_FILE.write_text(json.dumps(scores))
    except OSError:
        pass


shame_scores = load_shame_scores()  # {room code: {player name: score}}


class Player:
    def __init__(self, ws, name, token=None):
        self.ws = ws  # None while disconnected
        self.name = name
        self.token = token  # lets this player take their seat back
        self.animal = ANIMALS[0]
        self.removal = None  # pending removal while disconnected
        self.hand = []
        self.pushing = False
        self.progress = 0.0
        self.lateral = 0.0
        self.pushed = None  # card being pushed, only told to the others on defeat

    def card_on_table(self):
        """The card this player is pushing and how close to the center it is:
        0% at the edge, where it leaves the hand, 100% on the pile."""
        if not self.pushing:
            return None
        distance = math.hypot(1 - self.progress, self.lateral / MAX_LATERAL)
        return {"value": self.pushed if self.pushed in self.hand else None,
                "percent": round(100 * max(0.0, 1 - distance))}


class Game:
    def __init__(self, code):
        self.code = code
        self.players = {}
        self.next_id = 1
        self.started = False
        self.level = 1
        self.lives = 3
        self.pile = []
        self.play_times = []  # start of the level, then each card played
        self.settings = {"starting_lives": 3, "starting_level": 1}
        self.locked = False
        self.awaiting_votes = False
        self.votes = {}  # {voter id: blamed id, or None for a blank vote}
        self.mistake = None  # what the players need to know to judge the last mistake
        self.defeat = None  # last defeat_reveal message, while voting
        self.shame_scores = shame_scores.get(code, {})
        self.tasks = set()

    def spawn(self, coro):
        """Run a game step in the background, so that the connection that
        triggered it keeps being read during countdowns."""
        task = asyncio.create_task(coro)
        self.tasks.add(task)
        task.add_done_callback(self._task_done)

    def _task_done(self, task):
        self.tasks.discard(task)
        if not task.cancelled() and task.exception():
            logging.error("Room %s: game step failed", self.code, exc_info=task.exception())

    def add_player(self, ws, name, token=None):
        pid = self.next_id
        self.next_id += 1
        self.players[pid] = Player(ws, name, token)
        return pid

    def connected(self):
        return {pid: p for pid, p in self.players.items() if p.ws is not None}

    def choose_animal(self, pid, wanted):
        """Give a player the animal they want, or keep things as they are if
        someone else has it. Newcomers get the first one that is free."""
        taken = {p.animal for i, p in self.players.items() if i != pid}
        if wanted in ANIMALS and wanted not in taken:
            self.players[pid].animal = wanted
        elif self.players[pid].animal in taken:
            self.players[pid].animal = next(a for a in ANIMALS if a not in taken)

    def remove_player(self, pid):
        player = self.players.pop(pid, None)
        if player and player.removal:
            player.removal.cancel()
        self.votes.pop(pid, None)

    def all_voted(self):
        voters = self.connected()
        return bool(voters) and all(pid in self.votes for pid in voters)

    def can_deal_level(self, level):
        return len(self.players) > 0 and level * len(self.players) <= 100

    def deal_level(self):
        count_each = self.level
        values = random.sample(range(1, 101), count_each * len(self.players))
        random.shuffle(values)
        it = iter(values)
        for p in self.players.values():
            p.hand = sorted(next(it) for _ in range(count_each))
            p.pushing = False
            p.progress = 0.0
            p.lateral = 0.0
        self.pile = []
        self.play_times = []

    def hands_empty(self):
        return all(not p.hand for p in self.players.values())

    def lowest_overall(self):
        lows = [min(p.hand) for p in self.players.values() if p.hand]
        return min(lows) if lows else None

    def describe_mistake(self, pid, value, lowest):
        """The situation as the wrong card lands, before smaller cards are
        discarded."""
        return {
            "player": pid,
            "value": value,
            "previous": self.pile[-1] if self.pile else None,
            "seconds": round(self.play_times[-1] - self.play_times[-2], 2),
            "right_card": lowest,
            "hands": [
                {"id": i, "name": p.name, "hand": sorted(p.hand),
                 "on_table": None if i == pid else p.card_on_table()}
                for i, p in self.players.items()
            ],
        }

    def try_play(self, pid, value):
        player = self.players.get(pid)
        if player is None or value not in player.hand:
            return None
        lowest = self.lowest_overall()
        mistake = value != lowest
        player.hand.remove(value)
        self.play_times.append(time.monotonic())
        revealed = []
        if mistake:
            self.mistake = self.describe_mistake(pid, value, lowest)
            # The rule of the game: a card played too early reveals and discards
            # every smaller card, across everyone's hand, automatically.
            for p in self.players.values():
                lower = [c for c in p.hand if c < value]
                for c in lower:
                    p.hand.remove(c)
                    revealed.append(c)
            self.lives -= 1
        self.pile.append(value)
        player.pushing = False
        player.progress = 0.0
        player.lateral = 0.0
        return {"mistake": mistake, "revealed": revealed, "value": value}


rooms = {}


def normalize_code(value):
    """Room codes are case-insensitive letters and digits, 12 at most."""
    return re.sub(r"[^A-Z0-9]", "", str(value or "").upper())[:12] or DEFAULT_ROOM


def public_state(game):
    return {
        "type": "state",
        "level": game.level,
        "lives": game.lives,
        "pile": game.pile,
        "started": game.started,
        "locked": game.locked,
        "settings": game.settings,
        "awaiting_votes": game.awaiting_votes,
        "votes_cast": len(game.votes),
        "players": [
            {
                "id": pid,
                "name": p.name,
                "animal": p.animal,
                "connected": p.ws is not None,
                "cards_left": len(p.hand),
                "pushing": p.pushing,
                "progress": p.progress,
                "lateral": p.lateral,
                "shame": game.shame_scores.get(p.name, 0),
            }
            for pid, p in game.players.items()
        ],
    }


async def send_to(player, msg):
    if player.ws is None:
        return
    try:
        await player.ws.send_str(json.dumps(msg))
    except (ConnectionResetError, RuntimeError):
        pass


async def broadcast(game, msg):
    for p in list(game.players.values()):
        await send_to(p, msg)


async def broadcast_state(game):
    await broadcast(game, public_state(game))


async def broadcast_move(game, pid):
    """A hand moving over the table, many times per second: only that, so
    that the others see it with as little delay as possible."""
    player = game.players[pid]
    move = {"type": "move", "id": pid, "pushing": player.pushing,
            "progress": player.progress, "lateral": player.lateral}
    state = None
    for i, p in list(game.players.items()):
        if p.token is None:  # the desktop client only knows "state"
            state = state or public_state(game)
            await send_to(p, state)
        elif i != pid:
            await send_to(p, move)


async def send_hands(game):
    for p in list(game.players.values()):
        await send_to(p, {"type": "hand", "hand": p.hand})


async def handle_defeat(game):
    """Instead of ending the game right away: leave the table frozen for a
    moment, then reveal the hands and open a vote on who's to blame."""
    await asyncio.sleep(DEFEAT_PAUSE_SECONDS)
    game.awaiting_votes = True
    game.votes = {}
    game.defeat = {"type": "defeat_reveal", **game.mistake}
    await send_hands(game)
    await broadcast(game, game.defeat)
    await broadcast_state(game)


async def resolve_votes(game):
    game.awaiting_votes = False
    game.defeat = None
    tally = {}
    for target_pid in game.votes.values():
        tally[target_pid] = tally.get(target_pid, 0) + 1
    blank = tally.pop(None, 0)
    max_votes = max(tally.values(), default=0)
    # Nobody is blamed unless they got more votes than "nobody's fault".
    if blank >= max_votes:
        max_votes = None
    blamed_names = []
    for target_pid, count in tally.items():
        if count == max_votes and target_pid in game.players:
            name = game.players[target_pid].name
            game.shame_scores[name] = game.shame_scores.get(name, 0) + 1
            blamed_names.append(name)
    shame_scores[game.code] = game.shame_scores
    save_shame_scores(shame_scores)

    tally_by_name = {
        game.players[target_pid].name: count
        for target_pid, count in tally.items()
        if target_pid in game.players
    }
    await broadcast(game, {
        "type": "vote_result",
        "tally": tally_by_name,
        "blank": blank,
        "blamed": blamed_names,
        "shame_scores": game.shame_scores,
    })
    await broadcast_state(game)

    await asyncio.sleep(VOTE_RESULT_DISPLAY_SECONDS)
    game.started = False
    game.locked = False
    await broadcast(game, {"type": "game_over", "won": False, "level": game.level})
    await broadcast_state(game)


async def start_level(game):
    if not game.can_deal_level(game.level):
        game.started = False
        game.locked = False
        await broadcast(game, {"type": "game_over", "won": True, "level": game.level - 1})
        return
    game.deal_level()
    game.locked = True
    # Hands are sent before the countdown: everyone already sees their
    # cards during the "3, 2, 1" and can start thinking.
    await send_hands(game)
    await broadcast(game, {"type": "level_countdown", "level": game.level, "lives": game.lives,
                      "seconds": COUNTDOWN_SECONDS})
    await broadcast_state(game)
    await asyncio.sleep(COUNTDOWN_SECONDS)
    game.play_times = [time.monotonic()]
    game.locked = False
    await broadcast(game, {"type": "level_go"})
    await broadcast_state(game)


async def begin_game(game):
    # Players who are away can't take part: free their seat.
    for pid, p in list(game.players.items()):
        if p.ws is None:
            game.remove_player(pid)
    game.level = game.settings["starting_level"]
    game.lives = game.settings["starting_lives"]
    await broadcast_state(game)
    await start_level(game)


async def remove_later(game, pid, seconds):
    await asyncio.sleep(seconds)
    game.players[pid].removal = None  # this very task: don't cancel it
    await forget_player(game, pid)


async def forget_player(game, pid):
    """Free a player's seat for good, and unblock the game if it was only
    waiting for them."""
    game.remove_player(pid)
    if not game.players:
        rooms.pop(game.code, None)
        return
    await after_departure(game)
    if game.started and not game.locked and game.hands_empty():
        game.locked = True
        game.level += 1
        game.spawn(start_level(game))


async def after_departure(game):
    if game.awaiting_votes and game.all_voted():
        game.awaiting_votes = False
        game.spawn(resolve_votes(game))
    await broadcast_state(game)


async def disconnect(game, pid, ws):
    player = game.players.get(pid)
    if player is None or player.ws is not ws:
        return  # seat already freed, or taken back by a newer connection
    if player.token is None:
        await forget_player(game, pid)
        return
    player.ws = None
    player.pushing = False
    player.progress = 0.0
    player.lateral = 0.0
    grace = GAME_GRACE_SECONDS if game.started else LOBBY_GRACE_SECONDS
    player.removal = asyncio.create_task(remove_later(game, pid, grace))
    await after_departure(game)


def find_seat(game, join):
    """The seat a returning player already holds, if any. "token" comes from
    the same browser tab. "previous" comes from another tab of the same
    browser, so it only counts if that seat is vacant: two tabs can be two
    players."""
    for pid, p in game.players.items():
        if p.token is None:
            continue
        if p.token == join.get("token"):
            return pid
        if p.token == join.get("previous") and p.ws is None:
            return pid
    return None


async def refuse(ws, code, reason):
    await ws.send_str(json.dumps({"type": "join_refused", "code": code, "reason": reason}))
    await ws.close()


async def join_room(ws, join):
    """Seat a player. Returns (game, pid), or None if they were refused."""
    code = normalize_code(join.get("room"))
    name = str(join.get("name") or "").strip()[:20] or "Player"
    game = rooms.get(code)
    if game is None:
        if len(rooms) >= MAX_ROOMS:
            await refuse(ws, "server_full", "Too many games on this server, try again later.")
            return None
        game = rooms[code] = Game(code)

    pid = find_seat(game, join)
    if pid is not None:
        player = game.players[pid]
        replaced, player.ws = player.ws, ws
        if player.removal:
            player.removal.cancel()
            player.removal = None
        if not game.started:
            player.name = name
        if replaced is not None:
            asyncio.create_task(replaced.close(code=CLOSE_REPLACED))
    else:
        if game.started:
            await refuse(ws, "in_progress", "A game is already in progress in this room.")
            return None
        if len(game.players) >= MAX_PLAYERS:
            away = [i for i, p in game.players.items() if p.ws is None]
            if not away:
                await refuse(ws, "full", f"This room is full ({MAX_PLAYERS} players).")
                return None
            game.remove_player(away[0])
        # Clients that don't handle reconnection (desktop) send no "token" key.
        token = secrets.token_urlsafe(16) if "token" in join else None
        pid = game.add_player(ws, name, token)
        game.choose_animal(pid, join.get("animal"))

    player = game.players[pid]
    await send_to(player, {"type": "welcome", "id": pid, "room": code, "token": player.token,
                           "started": game.started, "locked": game.locked})
    await broadcast_state(game)
    if game.started:
        await send_to(player, {"type": "hand", "hand": player.hand})
        if game.defeat:
            await send_to(player, game.defeat)
    return game, pid


def parse_message(msg):
    try:
        data = json.loads(msg.data)
    except ValueError:
        return {}
    return data if isinstance(data, dict) else {}


def number(value):
    return float(value) if isinstance(value, (int, float)) else 0.0


async def handle_message(game, pid, data):
    player = game.players[pid]
    mtype = data.get("type")

    if mtype == "ping":
        await send_to(player, {"type": "pong"})

    elif mtype == "config" and not game.started:
        lives = data.get("starting_lives")
        level = data.get("starting_level")
        if isinstance(lives, int) and 1 <= lives <= 20:
            game.settings["starting_lives"] = lives
        if isinstance(level, int) and 1 <= level <= 20:
            game.settings["starting_level"] = level
        await broadcast_state(game)

    elif mtype == "animal" and not game.started:
        game.choose_animal(pid, data.get("animal"))
        await broadcast_state(game)

    elif mtype == "start" and not game.started:
        if len(game.connected()) >= 2:
            game.started = True
            game.spawn(begin_game(game))

    elif mtype == "push" and game.started and not game.locked:
        player.pushing = True
        player.pushed = data.get("value")
        player.progress = max(0.0, min(1.0, number(data.get("progress"))))
        player.lateral = max(-MAX_LATERAL, min(MAX_LATERAL, number(data.get("lateral"))))
        await broadcast_move(game, pid)

    elif mtype == "release" and game.started and not game.locked:
        player.pushing = False
        player.progress = 0.0
        player.lateral = 0.0
        await broadcast_move(game, pid)

    elif mtype == "play" and game.started and not game.locked:
        value = data.get("value")
        result = game.try_play(pid, value)
        if result is not None:
            defeated = game.lives <= 0
            level_done = not defeated and game.hands_empty()
            game.locked = defeated or level_done
            await broadcast(game, {"type": "play_result", "player": pid,
                                   "defeated": defeated, **result})
            if defeated:
                # The others keep holding their cards until the vote.
                await send_to(player, {"type": "hand", "hand": player.hand})
                game.spawn(handle_defeat(game))
                return
            await send_hands(game)
            if level_done:
                game.level += 1
                game.spawn(start_level(game))
            else:
                await broadcast_state(game)

    elif mtype == "vote" and game.awaiting_votes:
        target_id = data.get("target_id", 0)  # null is a blank vote
        if target_id is None or (isinstance(target_id, int) and target_id in game.players):
            game.votes[pid] = target_id
            await broadcast_state(game)
            if game.awaiting_votes and game.all_voted():
                game.awaiting_votes = False
                game.spawn(resolve_votes(game))

    elif mtype == "chat":
        text = str(data.get("text", "")).strip()[:300]
        if text:
            await broadcast(game, {"type": "chat", "id": pid, "name": player.name, "text": text})


async def websocket_handler(request):
    ws = web.WebSocketResponse(max_msg_size=2 ** 16, heartbeat=HEARTBEAT_SECONDS)
    await ws.prepare(request)

    first = await ws.receive()
    if first.type != WSMsgType.TEXT:
        await ws.close()
        return ws

    seat = await join_room(ws, parse_message(first))
    if seat is None:
        return ws
    game, pid = seat

    try:
        async for msg in ws:
            player = game.players.get(pid)
            if player is None or player.ws is not ws:
                break  # this connection no longer holds the seat
            if msg.type == WSMsgType.TEXT:
                await handle_message(game, pid, parse_message(msg))
    finally:
        await disconnect(game, pid, ws)

    return ws


async def index_handler(request):
    return web.FileResponse(WEB_DIR / "index.html")


async def qr_handler(request):
    """QR code of a room's link, as seen from outside the hosting proxy."""
    scheme = request.headers.get("X-Forwarded-Proto", request.scheme).split(",")[0].strip()
    link = f"{scheme}://{request.host}/?room={normalize_code(request.query.get('room'))}"
    out = io.BytesIO()
    segno.make(link, error="m").save(out, kind="svg", scale=6, border=3, light="#ffffff")
    return web.Response(body=out.getvalue(), content_type="image/svg+xml")


async def health_handler(request):
    return web.Response(text="ok")


async def disable_stale_cache(request, response):
    # Browsers check for a newer version on each visit: friends get updates
    # right away instead of an old game.js that no longer matches the server.
    response.headers.setdefault("Cache-Control", "no-cache")


def create_app():
    app = web.Application()
    app.on_response_prepare.append(disable_stale_cache)
    app.router.add_get("/", index_handler)
    app.router.add_get("/ws", websocket_handler)
    app.router.add_get("/qr.svg", qr_handler)
    app.router.add_get("/healthz", health_handler)
    app.router.add_static("/", WEB_DIR)
    return app


def lan_address():
    """This machine's address on the local network (no packet is sent)."""
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        try:
            s.connect(("10.255.255.255", 1))
            return s.getsockname()[0]
        except OSError:
            return None


if __name__ == "__main__":
    print(f"MINDZE is running (Ctrl+C to stop)\n  On this computer:   http://localhost:{PORT}/", flush=True)
    if lan_address():
        print(f"  On the same Wi-Fi:  http://{lan_address()}:{PORT}/", flush=True)
    web.run_app(create_app(), host=HOST, port=PORT, print=None)
