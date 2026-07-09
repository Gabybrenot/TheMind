"""
Prototype - The Mind: mouse card selection and push

Concept:
  - You have a hand of cards (unique numbers between 1 and 100).
  - Click a card and drag it (button held) toward the pile in the
    center of the table.
  - If you release it close enough to the pile, it's played (placed on
    the stack).
  - If you release it far from the pile, it goes back to your hand.
  - You can move it forward, back, hesitate: as long as the button is
    held, you control its position.

Keys:
  - R: new deal (start over with a new hand)
"""

import random
import sys

import pygame

pygame.init()

WIDTH, HEIGHT = 1100, 700
screen = pygame.display.set_mode((WIDTH, HEIGHT))
pygame.display.set_caption("The Mind - card selection/push prototype")
clock = pygame.time.Clock()

font_card = pygame.font.SysFont(None, 60)
font_info = pygame.font.SysFont(None, 26)

CARD_W, CARD_H = 70, 100
HAND_Y = HEIGHT - 100
TABLE_CENTER = pygame.Vector2(WIDTH // 2, HEIGHT // 2 - 30)

# the table is a large ellipse; RX/RY = half-width / half-height
TABLE_RX, TABLE_RY = 210, 135
HAND_SIZE = 6

SNAP_SPEED = 12.0  # catch-up speed (higher = faster/stiffer)


class Card:
    def __init__(self, value):
        self.value = value
        self.pos = pygame.Vector2(0, 0)
        self.target = pygame.Vector2(0, 0)
        self.dragging = False
        self.played = False
        self.angle = 0.0


def deal_hand(size=HAND_SIZE):
    values = random.sample(range(1, 101), size)
    return [Card(v) for v in values]


def hand_slot_x(index, count):
    total_width = (count - 1) * (CARD_W + 15)
    start_x = WIDTH / 2 - total_width / 2
    return start_x + index * (CARD_W + 15)


def layout_hand(hand, dragging_card):
    """Places the cards still in hand back on their slot, except the one being dragged."""
    others = [c for c in hand if c is not dragging_card]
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


def draw_card(card):
    color = (200, 220, 255) if card.played else (235, 235, 235)
    surf = pygame.Surface((CARD_W, CARD_H), pygame.SRCALPHA)
    rect = surf.get_rect()
    pygame.draw.rect(surf, color, rect, border_radius=10)
    pygame.draw.rect(surf, (10, 10, 10), rect, width=2, border_radius=10)
    text = font_card.render(str(card.value), True, (15, 15, 15))
    surf.blit(text, text.get_rect(center=rect.center))
    if card.angle:
        surf = pygame.transform.rotate(surf, card.angle)
    screen.blit(surf, surf.get_rect(center=(int(card.pos.x), int(card.pos.y))))


def draw_table():
    over_table = dragging_card is not None and is_over_table(dragging_card.pos)
    felt_color = (46, 110, 70) if over_table else (36, 90, 58)
    rect = pygame.Rect(0, 0, TABLE_RX * 2, TABLE_RY * 2)
    rect.center = TABLE_CENTER
    pygame.draw.ellipse(screen, felt_color, rect)
    pygame.draw.ellipse(screen, (20, 60, 38), rect, width=5)
    label = font_info.render("table", True, (210, 225, 215))
    screen.blit(label, label.get_rect(center=(TABLE_CENTER.x, TABLE_CENTER.y - TABLE_RY - 22)))


hand = deal_hand()
played = []  # played pile, in order
layout_hand(hand, None)
for c in hand:
    c.pos.update(c.target)

dragging_card = None

running = True
while running:
    dt = clock.tick(60) / 1000.0
    mouse_pos = pygame.Vector2(pygame.mouse.get_pos())

    for event in pygame.event.get():
        if event.type == pygame.QUIT:
            running = False

        elif event.type == pygame.KEYDOWN:
            if event.key == pygame.K_r:
                hand = deal_hand()
                played = []
                layout_hand(hand, None)
                for c in hand:
                    c.pos.update(c.target)
                dragging_card = None

        elif event.type == pygame.MOUSEBUTTONDOWN and event.button == 1:
            # pick the hand card closest to under the cursor
            for c in reversed(hand):  # reversed: priority to the one drawn on top
                if card_rect(c).collidepoint(mouse_pos):
                    dragging_card = c
                    c.dragging = True
                    layout_hand(hand, dragging_card)
                    break

        elif event.type == pygame.MOUSEBUTTONUP and event.button == 1:
            if dragging_card is not None:
                dragging_card.dragging = False
                if is_over_table(dragging_card.pos):
                    # card played: it joins the pile, stacked at the center of the table
                    hand.remove(dragging_card)
                    dragging_card.played = True
                    stack_index = len(played)
                    played.append(dragging_card)
                    offset = pygame.Vector2(
                        random.uniform(-14, 14),
                        random.uniform(-10, 10) - stack_index * 1.5,
                    )
                    dragging_card.target.update(TABLE_CENTER + offset)
                    dragging_card.angle = random.uniform(-12, 12)
                else:
                    layout_hand(hand, None)
                dragging_card = None

    # ongoing movement (follows the mouse)
    if dragging_card is not None:
        dragging_card.pos.update(mouse_pos)

    # catch-up animation toward the target for every other card
    lerp_factor = min(1.0, SNAP_SPEED * dt)
    for c in hand + played:
        if c is dragging_card:
            continue
        c.pos += (c.target - c.pos) * lerp_factor

    # --- rendering ---
    screen.fill((25, 25, 35))

    draw_table()

    for c in played:
        draw_card(c)
    for c in hand:
        if c is not dragging_card:
            draw_card(c)
    if dragging_card is not None:
        draw_card(dragging_card)

    info = "Drag a card onto the table (green zone) to play it | R: new deal"
    screen.blit(font_info.render(info, True, (255, 255, 255)), (20, 20))
    screen.blit(font_info.render(f"cards in hand: {len(hand)}  |  played: {len(played)}",
                                  True, (200, 200, 210)), (20, 48))

    pygame.display.flip()

pygame.quit()
sys.exit()
