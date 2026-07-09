"""
The Mind - serveur autoritaire + serveur web (2 a 8 joueurs)

Lancement :
    python3 mind_server.py

Ouvre http://localhost:8765/ dans un navigateur pour jouer (client web),
ou lance mind_client.py pour la version Pygame - les deux parlent le meme
protocole et peuvent se melanger dans la meme partie.

Pour jouer avec des amis en dehors de ton reseau local, lance un tunnel
(ex: ngrok http 8765) et envoie-leur le lien https public genere : la page
web et le websocket passent tous les deux par le meme port.
"""

import asyncio
import json
import random
import time
from pathlib import Path

from aiohttp import web, WSMsgType

HOST = "0.0.0.0"
PORT = 8765
WEB_DIR = Path(__file__).parent / "web"
SHAME_FILE = Path(__file__).parent / "shame_scores.json"

MAX_PLAYERS = 8
COUNTDOWN_SECONDS = 3
VOTE_RESULT_DISPLAY_SECONDS = 5


def load_shame_scores():
    try:
        return json.loads(SHAME_FILE.read_text())
    except (OSError, ValueError):
        return {}


def save_shame_scores(scores):
    try:
        SHAME_FILE.write_text(json.dumps(scores))
    except OSError:
        pass


class Player:
    def __init__(self, ws, name):
        self.ws = ws
        self.name = name
        self.hand = []
        self.pushing = False
        self.progress = 0.0
        self.lateral = 0.0


class Game:
    def __init__(self):
        self.players = {}
        self.next_id = 1
        self.started = False
        self.level = 1
        self.lives = 3
        self.pile = []
        self.play_times = []
        self.settings = {"starting_lives": 3, "starting_level": 1}
        self.locked = False
        self.awaiting_votes = False
        self.votes = {}
        self.shame_scores = load_shame_scores()

    def add_player(self, ws, name):
        pid = self.next_id
        self.next_id += 1
        self.players[pid] = Player(ws, name)
        return pid

    def remove_player(self, pid):
        self.players.pop(pid, None)
        self.votes.pop(pid, None)
        if not self.players:
            # Plus personne connecte : on repart sur un salon vierge plutot
            # que de rester bloque en "partie en cours" pour toujours.
            self.started = False
            self.locked = False
            self.awaiting_votes = False
            self.votes = {}
            self.level = 1
            self.lives = self.settings["starting_lives"]
            self.pile = []
            self.play_times = []

    def all_voted(self):
        return bool(self.players) and all(pid in self.votes for pid in self.players)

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

    def try_play(self, pid, value):
        player = self.players.get(pid)
        if player is None or value not in player.hand:
            return None
        lowest = self.lowest_overall()
        mistake = value != lowest
        player.hand.remove(value)
        revealed = []
        if mistake:
            # Regle du Mind : une carte jouee trop tot revele et defausse
            # automatiquement toutes les cartes plus petites, chez tout le monde.
            for p in self.players.values():
                lower = [c for c in p.hand if c < value]
                for c in lower:
                    p.hand.remove(c)
                    revealed.append(c)
            self.lives -= 1
        self.pile.append(value)
        self.play_times.append(time.monotonic())
        player.pushing = False
        player.progress = 0.0
        player.lateral = 0.0
        return {"mistake": mistake, "revealed": revealed, "value": value}


game = Game()


def public_state():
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
                "cards_left": len(p.hand),
                "pushing": p.pushing,
                "progress": p.progress,
                "lateral": p.lateral,
                "shame": game.shame_scores.get(p.name, 0),
            }
            for pid, p in game.players.items()
        ],
    }


async def broadcast(msg):
    data = json.dumps(msg)
    for p in list(game.players.values()):
        try:
            await p.ws.send_str(data)
        except (ConnectionResetError, RuntimeError):
            pass


async def broadcast_state():
    await broadcast(public_state())


async def send_hands():
    for p in list(game.players.values()):
        try:
            await p.ws.send_str(json.dumps({"type": "hand", "hand": p.hand}))
        except (ConnectionResetError, RuntimeError):
            pass


async def handle_defeat(fatal_value):
    """Au lieu de finir la partie tout de suite : on fige le jeu, on revele
    les mains restantes et on lance un vote sur le/la responsable."""
    game.locked = True
    game.awaiting_votes = True
    game.votes = {}
    seconds_since_previous = None
    if len(game.play_times) >= 2:
        seconds_since_previous = round(game.play_times[-1] - game.play_times[-2], 2)
    hands = [
        {"id": pid, "name": p.name, "hand": sorted(p.hand)}
        for pid, p in game.players.items()
    ]
    await broadcast({
        "type": "defeat_reveal",
        "value": fatal_value,
        "seconds_since_previous": seconds_since_previous,
        "hands": hands,
    })
    await broadcast_state()


async def resolve_votes():
    tally = {}
    for target_pid in game.votes.values():
        tally[target_pid] = tally.get(target_pid, 0) + 1
    max_votes = max(tally.values()) if tally else 0
    blamed_names = []
    for target_pid, count in tally.items():
        if count == max_votes and target_pid in game.players:
            name = game.players[target_pid].name
            game.shame_scores[name] = game.shame_scores.get(name, 0) + 1
            blamed_names.append(name)
    save_shame_scores(game.shame_scores)

    game.awaiting_votes = False
    tally_by_name = {
        game.players[target_pid].name: count
        for target_pid, count in tally.items()
        if target_pid in game.players
    }
    await broadcast({
        "type": "vote_result",
        "tally": tally_by_name,
        "blamed": blamed_names,
        "shame_scores": game.shame_scores,
    })
    await broadcast_state()

    await asyncio.sleep(VOTE_RESULT_DISPLAY_SECONDS)
    game.started = False
    game.locked = False
    await broadcast({"type": "game_over", "won": False, "level": game.level})
    await broadcast_state()


async def start_level():
    if not game.can_deal_level(game.level):
        game.started = False
        game.locked = False
        await broadcast({"type": "game_over", "won": True, "level": game.level - 1})
        return
    game.deal_level()
    game.locked = True
    # Les mains sont envoyees avant le decompte : chacun voit deja ses
    # cartes pendant le "3, 2, 1" et peut commencer a reflechir.
    await send_hands()
    await broadcast({"type": "level_countdown", "level": game.level, "lives": game.lives,
                      "seconds": COUNTDOWN_SECONDS})
    await broadcast_state()
    await asyncio.sleep(COUNTDOWN_SECONDS)
    game.locked = False
    await broadcast({"type": "level_go"})
    await broadcast_state()


async def begin_game():
    game.started = True
    game.level = game.settings["starting_level"]
    game.lives = game.settings["starting_lives"]
    await broadcast_state()
    await start_level()


async def websocket_handler(request):
    ws = web.WebSocketResponse(max_msg_size=2 ** 16)
    await ws.prepare(request)

    try:
        first = await ws.receive()
    except Exception:
        return ws
    if first.type != WSMsgType.TEXT:
        await ws.close()
        return ws

    join = json.loads(first.data)
    name = (join.get("name") or "Joueur").strip()[:20] or "Joueur"

    if game.started or len(game.players) >= MAX_PLAYERS:
        await ws.send_str(json.dumps({
            "type": "join_refused",
            "reason": "partie deja lancee ou complete",
        }))
        await ws.close()
        return ws

    pid = game.add_player(ws, name)
    await ws.send_str(json.dumps({"type": "welcome", "id": pid}))
    await broadcast_state()

    try:
        async for msg in ws:
            if msg.type != WSMsgType.TEXT:
                continue
            data = json.loads(msg.data)
            mtype = data.get("type")

            if mtype == "config" and not game.started:
                lives = data.get("starting_lives")
                level = data.get("starting_level")
                if isinstance(lives, int) and 1 <= lives <= 20:
                    game.settings["starting_lives"] = lives
                if isinstance(level, int) and 1 <= level <= 20:
                    game.settings["starting_level"] = level
                await broadcast_state()

            elif mtype == "start" and not game.started:
                if len(game.players) >= 2:
                    asyncio.create_task(begin_game())

            elif mtype == "push" and game.started and not game.locked:
                p = game.players.get(pid)
                if p:
                    p.pushing = True
                    p.progress = max(0.0, min(1.0, float(data.get("progress", 0.0))))
                    p.lateral = max(-400.0, min(400.0, float(data.get("lateral", 0.0))))
                    await broadcast_state()

            elif mtype == "release" and game.started and not game.locked:
                p = game.players.get(pid)
                if p:
                    p.pushing = False
                    p.progress = 0.0
                    p.lateral = 0.0
                    await broadcast_state()

            elif mtype == "play" and game.started and not game.locked:
                value = data.get("value")
                result = game.try_play(pid, value)
                if result is not None:
                    await broadcast({"type": "play_result", "player": pid, **result})
                    await send_hands()
                    if game.lives <= 0:
                        await handle_defeat(value)
                    elif game.hands_empty():
                        game.level += 1
                        await start_level()
                    else:
                        await broadcast_state()

            elif mtype == "vote" and game.awaiting_votes:
                target_id = data.get("target_id")
                if isinstance(target_id, int) and target_id in game.players:
                    game.votes[pid] = target_id
                    await broadcast_state()
                    if game.all_voted():
                        await resolve_votes()

            elif mtype == "chat":
                text = str(data.get("text", "")).strip()[:300]
                player = game.players.get(pid)
                if text and player:
                    await broadcast({"type": "chat", "id": pid, "name": player.name, "text": text})
    finally:
        game.remove_player(pid)
        if game.awaiting_votes and game.all_voted():
            await resolve_votes()
        await broadcast_state()

    return ws


async def index_handler(request):
    return web.FileResponse(WEB_DIR / "index.html")


def create_app():
    app = web.Application()
    app.router.add_get("/", index_handler)
    app.router.add_get("/ws", websocket_handler)
    app.router.add_static("/", WEB_DIR)
    return app


if __name__ == "__main__":
    print(f"Serveur The Mind sur http://{HOST}:{PORT}/  (Ctrl+C pour arreter)")
    web.run_app(create_app(), host=HOST, port=PORT, print=None)
