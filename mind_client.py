"""
The Mind - Pygame client

Launch (once mind_server.py is running):
    python3 mind_client.py                       -> connects to localhost
    python3 mind_client.py <server_ip>            -> connects to a remote server (LAN)
    python3 mind_client.py <server_ip> <name>     -> also sets the player name
    python3 mind_client.py "<game link>" <name>   -> joins the room of a shared link

Controls:
  - Drag a card from your hand toward the table (green zone) to play it.
  - Release outside the table to take it back into your hand.
  - In the lobby: +/- buttons to set the starting lives and cards,
    SPACE or click to start (2 players minimum).
  - During the game: "Sort" button (or D key) to flip the display order
    of your hand (ascending / descending).
  - End of game: "Play again" button (or SPACE) to return to the lobby.
"""

import asyncio
import json
import math
import queue
import random
import sys
import threading
from urllib.parse import parse_qs, urlsplit

import pygame
import websockets

DEFAULT_PORT = 8765

WIDTH, HEIGHT = 1200, 900
CARD_W, CARD_H = 70, 100
HAND_Y = HEIGHT - 100
TABLE_CENTER = pygame.Vector2(WIDTH // 2, 320)
TABLE_RX, TABLE_RY = 210, 135
SEAT_RX, SEAT_RY = 440, 230
SNAP_SPEED = 12.0


# --------------------------------------------------------------------------
# Networking: runs in a separate thread, talks to the Pygame thread via a
# queue (incoming messages) and asyncio.run_coroutine_threadsafe (outgoing
# messages).
# --------------------------------------------------------------------------

incoming = queue.Queue()
net_loop = None
net_ws = None


def parse_address(address):
    """(websocket uri, room or None) from a shared link or a bare host."""
    if "://" not in address:
        return f"ws://{address}:{DEFAULT_PORT}/ws", None
    link = urlsplit(address)
    scheme = "wss" if link.scheme == "https" else "ws"
    return f"{scheme}://{link.netloc}/ws", parse_qs(link.query).get("room", [None])[0]


def network_thread(uri, name, room):
    global net_loop
    net_loop = asyncio.new_event_loop()
    asyncio.set_event_loop(net_loop)
    net_loop.run_until_complete(network_main(uri, name, room))


async def network_main(uri, name, room):
    global net_ws
    try:
        async with websockets.connect(uri) as ws:
            net_ws = ws
            await ws.send(json.dumps({"type": "join", "name": name, "room": room}))
            async for raw in ws:
                incoming.put(json.loads(raw))
    except Exception as exc:
        incoming.put({"type": "connection_error", "reason": str(exc)})


def send_message(msg):
    if net_ws is not None and net_loop is not None:
        try:
            asyncio.run_coroutine_threadsafe(net_ws.send(json.dumps(msg)), net_loop)
        except Exception:
            pass


# --------------------------------------------------------------------------
# Card rendering
# --------------------------------------------------------------------------

pygame.init()
screen = pygame.display.set_mode((WIDTH, HEIGHT))
pygame.display.set_caption("The Mind")
clock = pygame.time.Clock()

font_card = pygame.font.SysFont(None, 56)
font_info = pygame.font.SysFont(None, 26)
font_seat = pygame.font.SysFont(None, 22)
font_big = pygame.font.SysFont(None, 72)


def make_card_surface(value, color):
    surf = pygame.Surface((CARD_W, CARD_H), pygame.SRCALPHA)
    rect = surf.get_rect()
    pygame.draw.rect(surf, color, rect, border_radius=10)
    pygame.draw.rect(surf, (10, 10, 10), rect, width=2, border_radius=10)
    text = font_card.render(str(value), True, (15, 15, 15))
    surf.blit(text, text.get_rect(center=rect.center))
    return surf


def blit_at(surf, pos, angle=0.0):
    if angle:
        surf = pygame.transform.rotate(surf, angle)
    screen.blit(surf, surf.get_rect(center=(int(pos.x), int(pos.y))))


def make_card_back():
    surf = pygame.Surface((CARD_W, CARD_H), pygame.SRCALPHA)
    rect = surf.get_rect()
    pygame.draw.rect(surf, (120, 20, 30), rect, border_radius=10)
    inner = rect.inflate(-14, -14)
    pygame.draw.rect(surf, (160, 45, 55), inner, width=3, border_radius=8)
    pygame.draw.rect(surf, (10, 10, 10), rect, width=2, border_radius=10)
    return surf


CARD_BACK_SURFACE = make_card_back()
CARD_BACK_MINI = pygame.transform.smoothscale(CARD_BACK_SURFACE, (22, 32))


def draw_mini_stack(pos, count):
    """Small stack of card backs representing how many cards a player is holding."""
    shown = min(count, 5)
    for i in range(shown):
        offset = pygame.Vector2(i * 4 - (shown - 1) * 2, -i * 3)
        screen.blit(CARD_BACK_MINI, CARD_BACK_MINI.get_rect(center=(pos.x + offset.x, pos.y + offset.y)))


class Card:
    def __init__(self, value):
        self.value = value
        self.pos = pygame.Vector2(0, 0)
        self.target = pygame.Vector2(0, 0)


def hand_slot_x(index, count):
    total_width = (count - 1) * (CARD_W + 15)
    start_x = WIDTH / 2 - total_width / 2
    return start_x + index * (CARD_W + 15)


def layout_hand(hand, dragging_card, descending=False):
    others = [c for c in hand if c is not dragging_card]
    others.sort(key=lambda c: c.value, reverse=descending)
    for i, c in enumerate(others):
        c.target.update(hand_slot_x(i, len(others)), HAND_Y)


def is_over_table(pos):
    dx = (pos.x - TABLE_CENTER.x) / TABLE_RX
    dy = (pos.y - TABLE_CENTER.y) / TABLE_RY
    return (dx * dx + dy * dy) <= 1.0


def card_rect(card):
    r = pygame.Rect(0, 0, CARD_W, CARD_H)
    r.center = (int(card.pos.x), int(card.pos.y))
    return r


def decompose_movement(origin, target, point):
    """Decompose `point` into (progress, lateral) along the origin->target axis.
    Used both to encode your own gesture and to reconstruct it for a remote
    seat, whatever its position around the table."""
    forward = target - origin
    dist = forward.length() or 1.0
    forward_unit = forward / dist
    perp_unit = pygame.Vector2(forward_unit.y, -forward_unit.x)
    rel = point - origin
    progress = rel.dot(forward_unit) / dist
    lateral = rel.dot(perp_unit)
    return max(0.0, min(1.0, progress)), lateral


def compose_position(origin, target, progress, lateral):
    forward = target - origin
    dist = forward.length() or 1.0
    forward_unit = forward / dist
    perp_unit = pygame.Vector2(forward_unit.y, -forward_unit.x)
    return origin + forward_unit * (progress * dist) + perp_unit * lateral


def seat_positions(n):
    if n <= 0:
        return []
    start_deg, end_deg = 200, 340
    pts = []
    for i in range(n):
        t = 0.5 if n == 1 else i / (n - 1)
        deg = start_deg + t * (end_deg - start_deg)
        rad = math.radians(deg)
        pts.append(pygame.Vector2(
            TABLE_CENTER.x + math.cos(rad) * SEAT_RX,
            TABLE_CENTER.y + math.sin(rad) * SEAT_RY,
        ))
    return pts


def draw_table(highlight):
    felt_color = (46, 110, 70) if highlight else (36, 90, 58)
    rect = pygame.Rect(0, 0, TABLE_RX * 2, TABLE_RY * 2)
    rect.center = TABLE_CENTER
    pygame.draw.ellipse(screen, felt_color, rect)
    pygame.draw.ellipse(screen, (20, 60, 38), rect, width=5)


def draw_pile(pile_values):
    for i, v in enumerate(pile_values):
        rng = random.Random(i * 97 + 13)
        offset = pygame.Vector2(rng.uniform(-14, 14), rng.uniform(-10, 10) - i * 1.5)
        angle = rng.uniform(-12, 12)
        blit_at(make_card_surface(v, (200, 220, 255)), TABLE_CENTER + offset, angle)


def draw_banner(text, sub=None):
    surf = font_big.render(text, True, (255, 255, 255))
    screen.blit(surf, surf.get_rect(center=(WIDTH / 2, HEIGHT / 2 - 20)))
    if sub:
        sub_surf = font_info.render(sub, True, (220, 220, 220))
        screen.blit(sub_surf, sub_surf.get_rect(center=(WIDTH / 2, HEIGHT / 2 + 30)))


# --------------------------------------------------------------------------
# Client state
# --------------------------------------------------------------------------

class ClientState:
    def __init__(self):
        self.phase = "connecting"  # connecting | lobby | playing | game_over
        self.my_id = None
        self.error = None
        self.players_public = {}   # id -> dict (order = order of arrival server-side)
        self.level = 1
        self.lives = 0
        self.pile = []
        self.hand = []             # list[Card], local player's hand
        self.banner = ""
        self.banner_timer = 0.0
        self.game_over_won = False
        self.game_over_level = 0
        self.settings = {"starting_lives": 3, "starting_level": 1}
        self.sort_descending = False
        self.countdown_remaining = 0.0
        self.locked = False


state = ClientState()
dragging_card = None
last_sent_progress = None
last_sent_lateral = None


def reconcile_hand(values):
    existing = {c.value: c for c in state.hand}
    new_hand = []
    for v in values:
        c = existing.get(v)
        if c is None:
            c = Card(v)
        new_hand.append(c)
    state.hand = new_hand
    layout_hand(state.hand, None, state.sort_descending)
    for c in state.hand:
        if c.pos == pygame.Vector2(0, 0):
            c.pos.update(c.target)


def handle_message(msg):
    global dragging_card
    mtype = msg.get("type")

    if mtype == "welcome":
        state.my_id = msg["id"]
        state.phase = "lobby"

    elif mtype == "join_refused":
        state.error = msg.get("reason", "connection refused")
        state.phase = "error"

    elif mtype == "connection_error":
        state.error = msg.get("reason", "connection error")
        state.phase = "error"

    elif mtype == "state":
        state.players_public = {p["id"]: p for p in msg["players"]}
        state.level = msg["level"]
        state.lives = msg["lives"]
        state.pile = msg["pile"]
        state.settings = msg["settings"]

    elif mtype == "level_countdown":
        state.level = msg["level"]
        state.lives = msg["lives"]
        state.pile = []
        state.phase = "playing"
        state.locked = True
        state.countdown_remaining = float(msg["seconds"])
        state.banner = f"Level {state.level}"
        state.banner_timer = 2.0
        dragging_card = None

    elif mtype == "level_go":
        state.locked = False

    elif mtype == "hand":
        reconcile_hand(msg["hand"])

    elif mtype == "play_result":
        if msg["mistake"]:
            revealed = msg["revealed"]
            extra = f", revealed cards: {revealed}" if revealed else ""
            state.banner = f"Mistake! Card {msg['value']} played too early{extra}"
        else:
            state.banner = f"Card {msg['value']} played!"
        state.banner_timer = 2.5

    elif mtype == "game_over":
        state.phase = "game_over"
        state.game_over_won = msg["won"]
        state.game_over_level = msg["level"]


LIVES_MINUS_RECT = pygame.Rect(0, 0, 34, 34)
LIVES_MINUS_RECT.center = (WIDTH / 2 - 110, HEIGHT - 230)
LIVES_PLUS_RECT = pygame.Rect(0, 0, 34, 34)
LIVES_PLUS_RECT.center = (WIDTH / 2 + 110, HEIGHT - 230)

LEVEL_MINUS_RECT = pygame.Rect(0, 0, 34, 34)
LEVEL_MINUS_RECT.center = (WIDTH / 2 - 110, HEIGHT - 180)
LEVEL_PLUS_RECT = pygame.Rect(0, 0, 34, 34)
LEVEL_PLUS_RECT.center = (WIDTH / 2 + 110, HEIGHT - 180)

START_BUTTON_RECT = pygame.Rect(0, 0, 300, 54)
START_BUTTON_RECT.center = (WIDTH / 2, HEIGHT - 100)

SORT_BUTTON_RECT = pygame.Rect(WIDTH - 220, 16, 200, 34)


def draw_plus_minus_button(rect, label):
    pygame.draw.rect(screen, (70, 90, 120), rect, border_radius=6)
    pygame.draw.rect(screen, (150, 170, 200), rect, width=2, border_radius=6)
    text = font_info.render(label, True, (255, 255, 255))
    screen.blit(text, text.get_rect(center=rect.center))


def draw_lobby():
    screen.fill((25, 25, 35))
    title = font_big.render("The Mind - waiting room", True, (255, 255, 255))
    screen.blit(title, title.get_rect(center=(WIDTH / 2, 90)))
    names = [p["name"] for p in state.players_public.values()]
    for i, name in enumerate(names):
        line = font_info.render(f"- {name}", True, (220, 220, 220))
        screen.blit(line, (WIDTH / 2 - 100, 150 + i * 28))

    lives_label = font_info.render(f"Starting lives: {state.settings['starting_lives']}", True, (220, 220, 230))
    screen.blit(lives_label, lives_label.get_rect(center=(WIDTH / 2, HEIGHT - 230)))
    draw_plus_minus_button(LIVES_MINUS_RECT, "-")
    draw_plus_minus_button(LIVES_PLUS_RECT, "+")

    level_label = font_info.render(f"Starting cards: {state.settings['starting_level']}", True, (220, 220, 230))
    screen.blit(level_label, level_label.get_rect(center=(WIDTH / 2, HEIGHT - 180)))
    draw_plus_minus_button(LEVEL_MINUS_RECT, "-")
    draw_plus_minus_button(LEVEL_PLUS_RECT, "+")

    can_start = len(names) >= 2
    pygame.draw.rect(screen, (74, 125, 255) if can_start else (60, 60, 70), START_BUTTON_RECT, border_radius=10)
    start_label = "Start the game" if can_start else "Waiting for a 2nd player..."
    start_text = font_info.render(start_label, True, (255, 255, 255))
    screen.blit(start_text, start_text.get_rect(center=START_BUTTON_RECT.center))


def draw_playing():
    global dragging_card
    screen.fill((25, 25, 35))

    over_table = dragging_card is not None and is_over_table(dragging_card.pos)
    draw_table(over_table)
    draw_pile(state.pile)

    others = [p for pid, p in state.players_public.items() if pid != state.my_id]
    for seat_pos, p in zip(seat_positions(len(others)), others):
        count_word = "card" if p["cards_left"] <= 1 else "cards"
        name_surf = font_seat.render(f"{p['name']} - {p['cards_left']} {count_word}", True, (210, 210, 220))
        screen.blit(name_surf, name_surf.get_rect(center=(seat_pos.x, seat_pos.y - 34)))
        draw_mini_stack(seat_pos, p["cards_left"])
        if p["pushing"]:
            ghost_pos = compose_position(seat_pos, TABLE_CENTER, p["progress"], p.get("lateral", 0.0))
            blit_at(CARD_BACK_SURFACE, ghost_pos)

    for c in state.hand:
        if c is not dragging_card:
            blit_at(make_card_surface(c.value, (235, 235, 235)), c.pos)
    if dragging_card is not None:
        blit_at(make_card_surface(dragging_card.value, (235, 235, 235)), dragging_card.pos)

    info = font_info.render(
        f"Level {state.level}  |  Lives: {state.lives}  |  Cards in hand: {len(state.hand)}",
        True, (255, 255, 255),
    )
    screen.blit(info, (20, 20))

    pygame.draw.rect(screen, (60, 60, 80), SORT_BUTTON_RECT, border_radius=6)
    pygame.draw.rect(screen, (140, 140, 170), SORT_BUTTON_RECT, width=2, border_radius=6)
    sort_label = "Sort: descending" if state.sort_descending else "Sort: ascending"
    sort_text = font_info.render(sort_label, True, (255, 255, 255))
    screen.blit(sort_text, sort_text.get_rect(center=SORT_BUTTON_RECT.center))

    if state.banner_timer > 0:
        banner_surf = font_info.render(state.banner, True, (255, 220, 120))
        screen.blit(banner_surf, banner_surf.get_rect(center=(WIDTH / 2, 60)))

    if state.locked:
        value = math.ceil(state.countdown_remaining)
        label = "Go!" if value <= 0 else str(value)
        text = font_big.render(label, True, (255, 255, 255))
        screen.blit(text, text.get_rect(center=(TABLE_CENTER.x, TABLE_CENTER.y)))


REPLAY_BUTTON_RECT = pygame.Rect(0, 0, 260, 54)
REPLAY_BUTTON_RECT.center = (WIDTH / 2, HEIGHT / 2 + 60)


def draw_game_over():
    screen.fill((25, 25, 35))
    if state.game_over_won:
        draw_banner("WON!", f"All levels completed (level {state.game_over_level})")
    else:
        draw_banner("LOST...", f"Out of lives - level reached: {state.game_over_level}")
    pygame.draw.rect(screen, (74, 125, 255), REPLAY_BUTTON_RECT, border_radius=10)
    replay_text = font_info.render("Play again", True, (255, 255, 255))
    screen.blit(replay_text, replay_text.get_rect(center=REPLAY_BUTTON_RECT.center))


def main():
    global dragging_card, last_sent_progress, last_sent_lateral

    server_host = sys.argv[1] if len(sys.argv) > 1 else "localhost"
    if len(sys.argv) > 2:
        player_name = sys.argv[2]
    else:
        player_name = input("Your name: ").strip() or "Player"

    uri, room = parse_address(server_host)
    threading.Thread(target=network_thread, args=(uri, player_name, room), daemon=True).start()

    running = True
    while running:
        dt = clock.tick(60) / 1000.0
        mouse_pos = pygame.Vector2(pygame.mouse.get_pos())

        while True:
            try:
                msg = incoming.get_nowait()
            except queue.Empty:
                break
            handle_message(msg)

        for event in pygame.event.get():
            if event.type == pygame.QUIT:
                running = False

            elif event.type == pygame.KEYDOWN:
                if event.key == pygame.K_SPACE and state.phase == "lobby":
                    send_message({"type": "start"})
                elif event.key == pygame.K_SPACE and state.phase == "game_over":
                    state.phase = "lobby"
                elif event.key == pygame.K_d and state.phase == "playing":
                    state.sort_descending = not state.sort_descending
                    layout_hand(state.hand, dragging_card, state.sort_descending)

            elif event.type == pygame.MOUSEBUTTONDOWN and event.button == 1 and state.phase == "lobby":
                lives = state.settings["starting_lives"]
                level = state.settings["starting_level"]
                if LIVES_MINUS_RECT.collidepoint(mouse_pos):
                    send_message({"type": "config", "starting_lives": max(1, lives - 1), "starting_level": level})
                elif LIVES_PLUS_RECT.collidepoint(mouse_pos):
                    send_message({"type": "config", "starting_lives": min(20, lives + 1), "starting_level": level})
                elif LEVEL_MINUS_RECT.collidepoint(mouse_pos):
                    send_message({"type": "config", "starting_lives": lives, "starting_level": max(1, level - 1)})
                elif LEVEL_PLUS_RECT.collidepoint(mouse_pos):
                    send_message({"type": "config", "starting_lives": lives, "starting_level": min(20, level + 1)})
                elif START_BUTTON_RECT.collidepoint(mouse_pos) and len(state.players_public) >= 2:
                    send_message({"type": "start"})

            elif event.type == pygame.MOUSEBUTTONDOWN and event.button == 1 and state.phase == "playing":
                if SORT_BUTTON_RECT.collidepoint(mouse_pos):
                    state.sort_descending = not state.sort_descending
                    layout_hand(state.hand, dragging_card, state.sort_descending)
                elif not state.locked:
                    for c in reversed(state.hand):
                        if card_rect(c).collidepoint(mouse_pos):
                            dragging_card = c
                            last_sent_progress = None
                            last_sent_lateral = None
                            layout_hand(state.hand, dragging_card, state.sort_descending)
                            break

            elif event.type == pygame.MOUSEBUTTONDOWN and event.button == 1 and state.phase == "game_over":
                if REPLAY_BUTTON_RECT.collidepoint(mouse_pos):
                    state.phase = "lobby"

            elif event.type == pygame.MOUSEBUTTONUP and event.button == 1:
                if dragging_card is not None:
                    if is_over_table(dragging_card.pos):
                        send_message({"type": "play", "value": dragging_card.value})
                    else:
                        send_message({"type": "release"})
                        layout_hand(state.hand, None, state.sort_descending)
                    dragging_card = None

        if dragging_card is not None:
            dragging_card.pos.update(mouse_pos)
            hand_anchor = pygame.Vector2(hand_slot_x(0, 1), HAND_Y)
            progress, lateral = decompose_movement(hand_anchor, TABLE_CENTER, dragging_card.pos)
            progress_changed = last_sent_progress is None or abs(progress - last_sent_progress) > 0.005
            lateral_changed = last_sent_lateral is None or abs(lateral - last_sent_lateral) > 1.5
            if progress_changed or lateral_changed:
                send_message({"type": "push", "progress": progress, "lateral": lateral})
                last_sent_progress = progress
                last_sent_lateral = lateral

        if state.locked:
            state.countdown_remaining = max(0.0, state.countdown_remaining - dt)

        lerp_factor = min(1.0, SNAP_SPEED * dt)
        for c in state.hand:
            if c is dragging_card:
                continue
            c.pos += (c.target - c.pos) * lerp_factor

        if state.banner_timer > 0:
            state.banner_timer -= dt

        if state.phase == "connecting":
            screen.fill((25, 25, 35))
            msg_surf = font_big.render("Connecting to server...", True, (255, 255, 255))
            screen.blit(msg_surf, msg_surf.get_rect(center=(WIDTH / 2, HEIGHT / 2)))
        elif state.phase == "error":
            screen.fill((40, 20, 20))
            draw_banner("Connection error", state.error)
        elif state.phase == "lobby":
            draw_lobby()
        elif state.phase == "playing":
            draw_playing()
        elif state.phase == "game_over":
            draw_game_over()

        pygame.display.flip()

    pygame.quit()
    sys.exit()


if __name__ == "__main__":
    main()
