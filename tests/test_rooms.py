"""Rooms, reconnection and shared links. Run: python3 -m unittest discover tests"""

import asyncio
import json
import sys
import tempfile
import unittest
from pathlib import Path

from aiohttp.test_utils import AioHTTPTestCase

sys.path.insert(0, str(Path(__file__).parent.parent))
import mind_server  # noqa: E402


class RoomsTest(AioHTTPTestCase):
    async def get_application(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        mind_server.SHAME_FILE = Path(tmp.name) / "shame.json"
        mind_server.shame_scores.clear()
        mind_server.rooms.clear()
        mind_server.COUNTDOWN_SECONDS = 0.05
        mind_server.VOTE_RESULT_DISPLAY_SECONDS = 0.05
        mind_server.DEFEAT_PAUSE_SECONDS = 0.05
        mind_server.GAME_GRACE_SECONDS = 60
        return mind_server.create_app()

    async def join(self, name, room="ABCD", token=None, previous=None):
        ws = await self.client.ws_connect("/ws")
        await ws.send_json({"type": "join", "name": name, "room": room,
                            "token": token, "previous": previous})
        first = await ws.receive_json(timeout=2)
        return ws, first

    async def until(self, ws, mtype, check=lambda m: True):
        while True:
            msg = await ws.receive_json(timeout=2)
            if msg["type"] == mtype and check(msg):
                return msg

    async def start_two(self):
        a, wa = await self.join("Ana")
        b, wb = await self.join("Bob")
        await a.send_json({"type": "start"})
        hands = [(await self.until(ws, "hand"))["hand"] for ws in (a, b)]
        await self.until(a, "level_go")
        await self.until(b, "level_go")
        return a, wa, hands[0], b, wb, hands[1]

    async def test_rooms_are_separate(self):
        await self.join("Ana", "ROOM1")
        b, _ = await self.join("Bob", "room2")
        state = await self.until(b, "state")
        self.assertEqual([p["name"] for p in state["players"]], ["Bob"])

    async def test_seat_kept_after_connection_loss(self):
        a, _, _, b, wb, hand_b = await self.start_two()
        await b.close()
        await self.until(a, "state", lambda m: not m["players"][1]["connected"])
        b, again = await self.join("Bob", token=wb["token"])
        self.assertEqual((again["id"], again["started"]), (wb["id"], True))
        self.assertEqual((await self.until(b, "hand"))["hand"], hand_b)

    async def test_other_tab_does_not_steal_a_connected_seat(self):
        _, first = await self.join("Ana")
        _, second = await self.join("Ana 2", previous=first["token"])
        self.assertNotEqual(first["id"], second["id"])

    async def test_newcomer_refused_during_game(self):
        await self.start_two()
        _, msg = await self.join("Cleo")
        self.assertEqual((msg["type"], msg["code"]), ("join_refused", "in_progress"))

    async def test_game_continues_when_missing_player_is_dropped(self):
        mind_server.GAME_GRACE_SECONDS = 0.1
        a, _, hand_a, b, _, hand_b = await self.start_two()
        low_ws = a if hand_a < hand_b else b
        gone = b if low_ws is a else a
        await low_ws.send_json({"type": "play", "value": min(hand_a + hand_b)})
        await gone.close()
        await self.until(low_ws, "level_countdown", lambda m: m["level"] == 2)

    async def lose(self, push=None):
        """Two players on their last life: the one with the highest card plays
        it too early. Returns everything needed to vote."""
        a, wa = await self.join("Ana")
        b, wb = await self.join("Bob")
        await a.send_json({"type": "config", "starting_lives": 1, "starting_level": 2})
        await a.send_json({"type": "start"})
        hands = {ws: (await self.until(ws, "hand"))["hand"] for ws in (a, b)}
        await self.until(a, "level_go")
        await self.until(b, "level_go")
        loser = max(hands, key=lambda ws: max(hands[ws]))
        other = b if loser is a else a
        if push:
            await other.send_json({"type": "push", "value": hands[other][0], **push})
            await self.until(loser, "move")
        await loser.send_json({"type": "play", "value": max(hands[loser])})
        result = await self.until(loser, "play_result")
        self.assertTrue(result["defeated"])
        reveal = await self.until(a, "defeat_reveal")
        ids = {a: wa["id"], b: wb["id"]}
        return a, b, loser, other, hands, ids, reveal

    async def test_defeat_vote_then_back_to_lobby(self):
        a, b, *_ = await self.lose()
        for ws in (a, b):
            await ws.send_json({"type": "vote", "target_id": 1})
        await self.until(a, "game_over")
        saved = json.loads(mind_server.SHAME_FILE.read_text())
        self.assertEqual(saved, {"ABCD": {"Ana": 1}})
        _, msg = await self.join("Cleo")
        self.assertEqual(msg["type"], "welcome")

    async def test_defeat_tells_what_everyone_was_doing(self):
        # 0.64 of the way forward, 0.27 to the side: 0.45 away from the center
        a, b, loser, other, hands, ids, reveal = await self.lose({"progress": 0.64, "lateral": 129.6})
        everything = sorted(hands[a] + hands[b])
        self.assertEqual((reveal["player"], reveal["value"], reveal["previous"], reveal["right_card"]),
                         (ids[loser], everything[-1], None, everything[0]))
        self.assertGreaterEqual(reveal["seconds"], 0)
        by_id = {h["id"]: h for h in reveal["hands"]}
        self.assertEqual(by_id[ids[other]]["hand"], hands[other])
        self.assertEqual(by_id[ids[other]]["on_table"], {"value": hands[other][0], "percent": 55})
        self.assertIsNone(by_id[ids[loser]]["on_table"])

    async def test_vote_waits_for_the_pause(self):
        mind_server.DEFEAT_PAUSE_SECONDS = 0.3
        start = asyncio.get_running_loop().time()
        await self.lose()
        self.assertGreaterEqual(asyncio.get_running_loop().time() - start, 0.3)

    async def test_blank_votes(self):
        # A tie between a player and "nobody's fault" blames nobody.
        for votes, blank in (([None, None], 2), ([None, 1], 1)):
            mind_server.rooms.clear()
            a, b, *_ = await self.lose()
            for ws, target in zip((a, b), votes):
                await ws.send_json({"type": "vote", "target_id": target})
            result = await self.until(a, "vote_result")
            self.assertEqual((result["blank"], result["blamed"], result["shame_scores"]), (blank, [], {}))

    async def test_animals_are_unique_and_can_be_changed(self):
        a, wa = await self.join("Ana")
        b, wb = await self.join("Bob")
        animals = lambda m: [p["animal"] for p in m["players"]]
        self.assertEqual(animals(await self.until(b, "state")), ["cat", "fox"])
        await b.send_json({"type": "animal", "animal": "cat"})  # taken
        await b.send_json({"type": "animal", "animal": "dragon"})  # unknown
        await b.send_json({"type": "animal", "animal": "owl"})
        state = await self.until(b, "state", lambda m: animals(m)[1] != "fox")
        self.assertEqual(animals(state), ["cat", "owl"])

    async def test_others_receive_the_exact_position_of_a_hand(self):
        a, wa, _, b, _, _ = await self.start_two()
        await a.send_json({"type": "push", "progress": 0.7312, "lateral": -431.25})
        move = await self.until(b, "move")
        self.assertEqual((move["id"], move["pushing"], move["progress"], move["lateral"]),
                         (wa["id"], True, 0.7312, -431.25))
        await a.send_json({"type": "release"})
        self.assertFalse((await self.until(b, "move"))["pushing"])

    async def test_desktop_client_still_receives_moves_as_state(self):
        desktop = await self.client.ws_connect("/ws")
        await desktop.send_json({"type": "join", "name": "Desk", "room": "ABCD"})
        a, wa = await self.join("Ana")
        await a.send_json({"type": "start"})
        await self.until(a, "level_go")
        await a.send_json({"type": "push", "progress": 0.5, "lateral": 0})
        await self.until(desktop, "state", lambda m: m["players"][-1]["progress"] == 0.5)

    async def test_empty_room_is_deleted(self):
        mind_server.LOBBY_GRACE_SECONDS, saved = 0.05, mind_server.LOBBY_GRACE_SECONDS
        self.addCleanup(setattr, mind_server, "LOBBY_GRACE_SECONDS", saved)
        a, _ = await self.join("Ana")
        await a.close()
        await asyncio.sleep(0.2)
        self.assertEqual(mind_server.rooms, {})

    async def test_malformed_messages_are_ignored(self):
        a, _ = await self.join("Ana")
        for raw in ("not json", "[]", '{"type": "config", "starting_lives": "x"}'):
            await a.send_str(raw)
        await a.send_json({"type": "ping"})
        await self.until(a, "pong")

    async def test_qr_code(self):
        response = await self.client.get("/qr.svg?room=ABCD")
        self.assertEqual(response.content_type, "image/svg+xml")


if __name__ == "__main__":
    unittest.main()
