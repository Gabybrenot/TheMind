"use strict";

// The table as seen from your chair: a small 3D scene projected onto a 2D
// canvas. World axes: x to the right, y up (0 = table top), z away from you;
// the pile is at the origin. game.js owns the state of the game; this file
// only shows it.
//
// The table is round and every hand starts at the same distance from the
// pile (HAND_R). A card being pushed has one position on the table, the same
// for everyone: each screen shows that very position from its own seat.

const Table = (() => {
  const canvas = document.getElementById("game");
  const ctx = canvas.getContext("2d");
  const calmMotion = matchMedia("(prefers-reduced-motion: reduce)");

  const TABLE_R = 1.08;
  const HAND_R = 0.92; // where a card is when it leaves a hand
  const PILE_R = 0.3; // a card released closer than that is played
  const PLAY_PERCENT = 100 * (1 - PILE_R / HAND_R); // the same, from the edge (0) to the center (100)
  const RINGS = [0.5, 0.71, HAND_R]; // marks to judge distances by
  const SEAT_R = 1.22;
  const CARD_W = 0.3;
  const CARD_H = CARD_W * CARD_RATIO;
  const HEAD = 0.17; // half the width of a head
  const HEAD_Y = 0.5; // height of its center above the table
  // The server carries sideways movement in the pixels of a 1200x900 screen
  // where the hand is 480 px away from the pile.
  const LATERAL_UNIT = 480;

  let W = 0;
  let H = 0;
  let seats = []; // other players: { id, angle, x, z, ... }
  const seatMemory = new Map(); // id -> animation state that outlives a frame
  let pile = []; // cards on the table: { value, from, t, dx, dz, angle }
  let leaving = []; // cards being cleared away after a level
  let bigText = null;
  let shake = 0;
  let tension = 0; // 0 calm to 1: a card is about to be played
  let ownArm = null; // your arm going back after playing: { x, y, t }
  let time = 0;

  // ------------------------------------------------------------------
  // Camera
  // ------------------------------------------------------------------

  const cam = { y: 1, z: -2, sin: 0, cos: 1, f: 0, cx: 0, cy: 0 };
  let portrait = false;
  // Upright phones show the depth of the scene stretched, as if seen from
  // higher up. It applies to everything on the table, marks included, so
  // distances still compare the same way.
  let stretch = 1;

  function rawProject(x, y, z, f, cx, cy) {
    const dy = y - cam.y;
    const dz = z * stretch - cam.z;
    const depth = Math.max(0.05, dz * cam.cos - dy * cam.sin);
    const k = f / depth;
    return { x: cx + x * k, y: cy - (dy * cam.cos + dz * cam.sin) * k, k };
  }

  function project(x, y, z) {
    return rawProject(x, y, z, cam.f, cam.cx, cam.cy);
  }

  // The point of the table top that is under a point of the screen.
  function unproject(pos) {
    const right = (pos.x - cam.cx) / cam.f;
    const up = (cam.cy - pos.y) / cam.f;
    const slope = Math.min(-0.05, up * cam.cos - cam.sin); // never above the horizon
    const t = -cam.y / slope;
    return { x: right * t, z: (cam.z + t * (cam.cos + up * cam.sin)) / stretch };
  }

  // Screen box, for a zoom of 1, that has to stay visible.
  function sceneBox() {
    const box = { left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity };
    const include = (x, y, z) => {
      const p = rawProject(x, y, z, 1, 0, 0);
      box.left = Math.min(box.left, p.x);
      box.right = Math.max(box.right, p.x);
      box.top = Math.min(box.top, p.y);
      box.bottom = Math.max(box.bottom, p.y);
    };
    for (const s of seats) {
      include(s.x - HEAD * 1.4, HEAD_Y + HEAD * 1.6, s.z);
      include(s.x + HEAD * 1.4, HEAD_Y + HEAD * 1.6, s.z);
    }
    for (const x of [-1, 1]) include(x * TABLE_R * 0.8, 0, 0.3);
    include(0, HEAD_Y + HEAD * 1.6, SEAT_R);
    include(0, 0, -HAND_R);
    return box;
  }

  // Aim and zoom so that every player fits between the top of the screen
  // and your own cards. On an upright phone you look further down, which
  // uses the height of the screen.
  function aimCamera(dt) {
    const top = H < 480 ? 24 : 92;
    const bottom = handTop() + handCardSize().h * 0.12;
    const shape = Math.max(0, Math.min(1, (W / Math.max(1, bottom - top) - 0.7) / 0.9));
    portrait = shape < 0.35;
    stretch = 1.5 - 0.5 * shape + (portrait && seats.length > 5 ? 0.15 : 0);
    const pitch = (56 - 18 * shape) * (Math.PI / 180);
    cam.sin = Math.sin(pitch);
    cam.cos = Math.cos(pitch);

    let box;
    let f;
    const closest = 3.6 - 1.7 * shape; // from too close, far players get tiny
    for (let distance = 4.5; ; distance -= 0.1) {
      cam.y = distance * cam.sin;
      cam.z = -distance * cam.cos;
      box = sceneBox();
      const fitWidth = (W - 16) / (box.right - box.left);
      const fitHeight = (bottom - top) / (box.bottom - box.top);
      f = Math.min(fitWidth, fitHeight);
      if (distance <= closest || fitHeight < fitWidth) break;
    }
    const spare = bottom - top - (box.bottom - box.top) * f;
    const target = {
      f,
      cx: W / 2 - ((box.left + box.right) / 2) * f,
      cy: top + spare * 0.7 - box.top * f,
    };
    const step = cam.f ? 1 - Math.exp(-7 * dt) : 1;
    for (const key of ["f", "cx", "cy"]) cam[key] += (target[key] - cam[key]) * step;
  }

  // ------------------------------------------------------------------
  // Your hand
  // ------------------------------------------------------------------

  let handRows = 1;

  function handCardSize() {
    const w = Math.round(Math.max(66, Math.min(138, W * 0.23, H * 0.24)));
    return { w, h: w * CARD_RATIO };
  }

  function handBaseY() {
    return H - handCardSize().h * 0.46;
  }

  function handTop() {
    const { h } = handCardSize();
    return handBaseY() - h * 0.55 - (handRows - 1) * h * 0.42;
  }

  // Slots of a held fan of cards, in reading order. Too many cards for the
  // width: the first ones go to rows behind.
  function handSlots(count) {
    const { w, h } = handCardSize();
    const usable = Math.min(W - w - 28, 900);
    const perRow = Math.floor(usable / (w * 0.42)) + 1;
    handRows = Math.max(1, Math.min(3, Math.ceil(count / perRow)));
    const slots = [];
    for (let row = 0; row < handRows; row++) {
      const n = Math.floor(count / handRows) + (row < count % handRows ? 1 : 0);
      const gap = n > 1 ? Math.min(w * 0.94, usable / (n - 1)) : 0;
      for (let i = 0; i < n; i++) {
        const offset = (i - (n - 1) / 2) * gap;
        const bend = offset / Math.max(500, W * 0.9);
        slots.push({
          x: W / 2 + offset,
          y: handBaseY() - (handRows - 1 - row) * h * 0.42 + bend * bend * 210,
          angle: bend * 0.42,
        });
      }
    }
    return slots;
  }

  function cardAt(hand, pos) {
    const { w, h } = handCardSize();
    for (let i = hand.length - 1; i >= 0; i--) {
      const c = hand[i];
      const dx = pos.x - c.x;
      const dy = pos.y - c.y;
      const x = dx * Math.cos(-c.angle) - dy * Math.sin(-c.angle);
      const y = dx * Math.sin(-c.angle) + dy * Math.cos(-c.angle);
      if (Math.abs(x) <= w / 2 && Math.abs(y) <= h / 2) return c;
    }
    return null;
  }

  // ------------------------------------------------------------------
  // Pushing a card toward the pile
  // ------------------------------------------------------------------

  // A move is { progress, lateral }: how much of the way from the hand to
  // the pile is done (1 = on the pile), and how far to the left of that way.

  // The move that puts your card under a point of your screen.
  function toMove(pos) {
    const { x, z } = unproject(pos);
    return {
      progress: Math.max(0, Math.min(1, 1 + z / HAND_R)),
      lateral: Math.max(-1, Math.min(1, -x / HAND_R)) * LATERAL_UNIT,
    };
  }

  // Where a move puts a card on the table, for a player sitting at an angle
  // (0 = opposite you, PI = you).
  function toTable({ progress, lateral }, angle) {
    const out = (1 - progress) * HAND_R;
    const left = (lateral / LATERAL_UNIT) * HAND_R;
    return {
      x: Math.sin(angle) * out + Math.cos(angle) * left,
      z: Math.cos(angle) * out - Math.sin(angle) * left,
    };
  }

  function isOnPile(move) {
    const at = toTable(move, Math.PI);
    return Math.hypot(at.x, at.z) < PILE_R;
  }

  // ------------------------------------------------------------------
  // Players around the table
  // ------------------------------------------------------------------

  const SPREAD = [0, 0, 40, 66, 78, 88, 98, 104]; // widest angle, by number of players

  function placeSeats(others) {
    const n = others.length;
    seats = others.map((player, i) => {
      const spread = (SPREAD[Math.min(n, 7)] * Math.PI) / 180;
      const angle = n > 1 ? -spread + (2 * spread * i) / (n - 1) : 0;
      if (!seatMemory.has(player.id)) {
        seatMemory.set(player.id, {
          mood: null, moodUntil: 0, bubble: null, blinkAt: 1 + Math.random() * 4,
          progress: 0, lateral: 0, empty: false, // the hand, and whether it let go of its card
        });
      }
      const memory = seatMemory.get(player.id);
      // Leans over the table while pushing.
      const r = SEAT_R - memory.progress * 0.1;
      return { id: player.id, player, memory, angle, x: Math.sin(angle) * r, z: Math.cos(angle) * r };
    });
  }

  function setMood(id, mood, seconds) {
    const memory = seatMemory.get(id);
    if (!memory) return;
    memory.mood = mood;
    memory.moodUntil = time + seconds;
  }

  function setMoodForAll(mood, seconds) {
    for (const s of seats) setMood(s.id, mood, seconds);
  }

  function say(id, text, seconds, big = false) {
    const memory = seatMemory.get(id);
    if (memory) memory.bubble = { text, until: time + seconds, born: time, big };
  }

  // Moves everyone's hand to where the server says it is, just smoothly
  // enough to hide the rhythm of the network.
  function moveHands(view, dt) {
    let closest = view.dragging ? toMove(view.dragging).progress : 0;
    for (const { player, memory } of seats) {
      const target = player.pushing ? player : { progress: 0, lateral: 0 };
      const step = 1 - Math.exp(-(player.pushing ? 32 : 9) * dt);
      if (player.pushing) memory.empty = false;
      memory.progress += (target.progress - memory.progress) * step;
      memory.lateral += (target.lateral - memory.lateral) * step;
      if (player.pushing) closest = Math.max(closest, memory.progress);
    }
    const goal = Math.max(0, (closest - 0.25) / 0.6);
    tension += (Math.min(1, goal) - tension) * (1 - Math.exp(-4 * dt));
  }

  function isReaching(seat) {
    return seat.player.pushing || seat.memory.progress > 0.02;
  }

  // ------------------------------------------------------------------
  // Cards on the table
  // ------------------------------------------------------------------

  function random01(n) {
    const x = Math.sin(n) * 10000;
    return x - Math.floor(x);
  }

  function pushToPile(value, from) {
    const seed = value * 97 + 13; // same mess for everyone
    pile.push({
      value,
      from,
      t: from ? 0 : 1,
      dx: (random01(seed) - 0.5) * 0.1,
      dz: (random01(seed + 1) - 0.5) * 0.08,
      angle: (random01(seed + 2) - 0.5) * 0.4,
    });
  }

  function cardPlayed(value, playerId, ownMove) {
    const seat = seats.find((s) => s.id === playerId);
    if (seat) {
      pushToPile(value, toTable(seat.memory, seat.angle));
      seat.memory.empty = true;
      say(playerId, String(value), 1.8, true);
    } else {
      const from = toTable(ownMove || { progress: 0, lateral: 0 }, Math.PI);
      pushToPile(value, from);
      const p = project(from.x, 0, from.z - CARD_H * 0.42);
      ownArm = { x: p.x, y: p.y, t: 0 };
    }
  }

  // The server's list wins over what was animated here.
  function syncPile(values) {
    const known = new Map(pile.map((c) => [c.value, c]));
    if (values.length === pile.length && values.every((v) => known.has(v))) return;
    pile = [];
    for (const v of values) {
      if (known.has(v)) pile.push(known.get(v));
      else pushToPile(v, null);
    }
  }

  function clearPile(delay) {
    for (const c of pile) leaving.push({ ...c, t: 1, wait: delay, out: 0 });
    pile = [];
  }

  // Transform that lays a card image on the table, with its long side
  // pointing at "angle".
  function flatMatrix(x, y, z, angle) {
    const c = project(x, y, z);
    const hw = CARD_W / 2;
    const hh = CARD_H / 2;
    const right = project(x + Math.cos(angle) * hw, y, z - Math.sin(angle) * hw);
    const down = project(x - Math.sin(angle) * hh, y, z - Math.cos(angle) * hh);
    return [
      (right.x - c.x) / (CARD_IMG_W / 2), (right.y - c.y) / (CARD_IMG_W / 2),
      (down.x - c.x) / (CARD_IMG_H / 2), (down.y - c.y) / (CARD_IMG_H / 2),
      c.x, c.y,
    ];
  }

  function uprightMatrix(x, y, width, angle) {
    const s = width / CARD_IMG_W;
    const cos = Math.cos(angle) * s;
    const sin = Math.sin(angle) * s;
    return [cos, sin, -sin, cos, x, y];
  }

  function drawCard(img, matrix, shadow = 0) {
    ctx.save();
    if (shadow) {
      const [a, b, c, d, e, f] = matrix;
      ctx.save();
      ctx.transform(a, b, c, d, e + shadow * 0.4, f + shadow);
      roundedRect(ctx, -CARD_IMG_W / 2, -CARD_IMG_H / 2, CARD_IMG_W, CARD_IMG_H, 26);
      ctx.fillStyle = "rgba(20, 10, 15, 0.28)";
      ctx.fill();
      ctx.restore();
    }
    ctx.transform(...matrix);
    ctx.drawImage(img, -CARD_IMG_W / 2, -CARD_IMG_H / 2);
    ctx.restore();
  }

  function easeOut(t) {
    return 1 - (1 - t) ** 3;
  }

  function drawPile(dt) {
    for (const c of leaving) {
      c.wait -= dt;
      if (c.wait <= 0) c.out += dt * 1.8;
      const slide = c.out * c.out * 4;
      drawCard(cardFaceImage(c.value), flatMatrix(c.dx + slide, 0.01, c.dz, c.angle), 2);
    }
    leaving = leaving.filter((c) => c.out < 1);

    pile.forEach((c, i) => {
      c.t = Math.min(1, c.t + dt * 4);
      const e = easeOut(c.t);
      const from = c.from || { x: c.dx, z: c.dz };
      const x = from.x + (c.dx - from.x) * e;
      const z = from.z + (c.dz - from.z) * e;
      drawCard(cardFaceImage(c.value), flatMatrix(x, Math.min(i, 30) * 0.004, z, c.angle * e), 3);
    });
  }

  // ------------------------------------------------------------------
  // The room and the table
  // ------------------------------------------------------------------

  const ROOM = { x: 2.3, floor: -0.8, back: 2.5 };

  function drawRoom() {
    ctx.fillStyle = COLORS.wall;
    ctx.fillRect(-30, -30, W + 60, H + 60);
    const near = cam.z - 3; // behind the camera: the floor fills the screen
    const back = project(-ROOM.x, ROOM.floor, ROOM.back);
    const front = project(-ROOM.x, ROOM.floor, near);
    const up = project(-ROOM.x, 6, ROOM.back);
    const upFront = project(-ROOM.x, 6, near);
    const mirror = (p) => ({ x: 2 * cam.cx - p.x, y: p.y });
    const fill = (points, color) => {
      ctx.fillStyle = color;
      ctx.beginPath();
      for (const p of points) ctx.lineTo(p.x, p.y);
      ctx.closePath();
      ctx.fill();
    };
    fill([back, up, upFront, front], COLORS.wallSide);
    fill([back, up, upFront, front].map(mirror), COLORS.wallSide);
    fill([back, mirror(back), mirror(front), front], COLORS.floor);
    ctx.strokeStyle = COLORS.skirting;
    ctx.lineWidth = Math.max(3, back.k * 0.05);
    ctx.lineJoin = "round";
    ctx.beginPath();
    for (const p of [front, back, mirror(back), mirror(front)]) ctx.lineTo(p.x, p.y);
    ctx.stroke();

    discPath(TABLE_R * 1.02, ROOM.floor, 1.7);
    ctx.fillStyle = "rgba(0, 20, 20, 0.3)";
    ctx.fill();
  }

  // "near": how much longer, and a little wider, the half on your side is.
  function discPath(radius, y, near = 1) {
    ctx.beginPath();
    for (let i = 0; i < 96; i++) {
      const a = (i / 96) * Math.PI * 2;
      const side = Math.cos(a) < 0 ? near : 1;
      const wide = 1 + (side - 1) * 0.5 * Math.cos(a) ** 2;
      const p = project(Math.sin(a) * radius * wide, y, Math.cos(a) * radius * side);
      ctx.lineTo(p.x, p.y);
    }
    ctx.closePath();
  }

  function drawTable(ready) {
    // Your side comes all the way to you, below your cards.
    const near = 1.7;
    discPath(TABLE_R, -0.09, near);
    ctx.fillStyle = COLORS.tableSide;
    ctx.fill();
    discPath(TABLE_R, 0, near);
    ctx.fillStyle = COLORS.tableRim;
    ctx.fill();
    discPath(TABLE_R - 0.035, 0, near);
    ctx.fillStyle = COLORS.table;
    ctx.fill();

    ctx.strokeStyle = COLORS.tableRing;
    ctx.lineWidth = 2;
    for (const r of RINGS) {
      discPath(r, 0);
      ctx.stroke();
    }
    // Lights up, on every screen, as soon as a card is close enough.
    discPath(PILE_R, 0);
    ctx.fillStyle = ready ? COLORS.accent : COLORS.tableRim;
    ctx.fill();
  }

  // The room fades around the table when a card gets close to the pile.
  let vignette = null;

  function drawVignette() {
    if (!vignette) {
      vignette = document.createElement("canvas");
      vignette.width = vignette.height = 128;
      const c = vignette.getContext("2d");
      const shade = c.createRadialGradient(64, 68, 26, 64, 64, 88);
      shade.addColorStop(0, "rgba(5, 20, 25, 0)");
      shade.addColorStop(1, "rgba(5, 20, 25, 1)");
      c.fillStyle = shade;
      c.fillRect(0, 0, 128, 128);
    }
    ctx.globalAlpha = 0.22 + tension * 0.5;
    ctx.drawImage(vignette, -30, -30, W + 60, H + 60);
    ctx.globalAlpha = 1;
  }

  // ------------------------------------------------------------------
  // Drawing the players
  // ------------------------------------------------------------------

  function poseOf(seat, view) {
    const { player, memory } = seat;
    if (!player.connected) return { ...CALM, mood: "sleep" };
    let mood = tension > 0.45 ? "intense" : "focus";
    if (time < memory.moodUntil) mood = memory.mood;
    else if (view.defeated) mood = "sad";

    if (time > memory.blinkAt + 0.12) memory.blinkAt = time + 2.5 + Math.random() * 5;
    // Everyone stares at the card that is moving, or else at the pile.
    let target = { x: 0, z: 0 };
    const mover = seats.find((s) => s.player.pushing);
    if (mover) target = toTable(mover.memory, mover.angle);
    else if (view.dragging) target = toTable(toMove(view.dragging), Math.PI);
    return {
      mood,
      blink: tension < 0.45 && time > memory.blinkAt, // nobody blinks now
      gazeX: Math.max(-1, Math.min(1, (target.x - seat.x) * 0.9)),
      gazeY: Math.max(0.3, Math.min(1, 0.9 - target.z * 0.5)),
      sweat: tension > 0.55 ? ((time * 0.45 + seat.id * 0.37) % 1) : 0,
    };
  }

  function drawPlayer(seat, view) {
    const { player, memory } = seat;
    const still = calmMotion.matches;
    const breath = still ? 0 : Math.sin(time * (1.5 + tension * 3) + seat.id * 1.7) * 0.006;
    const tremble = still || !player.connected ? 0 : Math.sin(time * 47 + seat.id) * 0.006 * Math.max(0, tension - 0.6);
    const p = project(seat.x + tremble, HEAD_Y + breath - memory.progress * 0.05, seat.z);
    const size = HEAD * p.k;
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.scale(size, size);
    // Back of the chair.
    roundedRect(ctx, -1.35, 0.75, 2.7, 4, 0.3);
    ctx.fillStyle = COLORS.skirting;
    ctx.fill();
    if (!player.connected) ctx.globalAlpha = 0.6;
    drawBody(ctx, player.animal);
    drawHead(ctx, player.animal, poseOf(seat, view));
    ctx.restore();
  }

  // The cards a player holds at the edge of the table, faces hidden until
  // a lost game reveals them.
  function drawPlayerCards(seat, view) {
    const { player, memory } = seat;
    const reaching = isReaching(seat);
    const at = { x: Math.sin(seat.angle) * 1.02, z: Math.cos(seat.angle) * 1.02 };
    const p = project(at.x, 0.12, at.z);
    const width = 0.15 * p.k;
    const x0 = p.x - width * 0.35;
    const revealed = view.revealed.get(player.id);
    const count = revealed ? revealed.length : player.cards_left - (reaching && !memory.empty ? 1 : 0);
    const spread = Math.min(width * 0.42, (width * 1.7) / Math.max(1, count - 1));
    for (let i = 0; i < count; i++) {
      const offset = i - (count - 1) / 2;
      const tilt = (offset / Math.max(count, 3)) * 0.7;
      drawCard(
        revealed ? cardFaceImage(revealed[i]) : cardBackImage(),
        uprightMatrix(x0 + offset * spread, p.y + Math.abs(tilt) * width * 0.45, width, tilt),
      );
    }
    const look = animalLook(player.animal);
    const paw = 0.05 * p.k;
    const reach = (Math.max(0, count - 1) / 2) * spread + width * 0.4;
    const color = look.dark && player.animal !== "tiger" ? look.dark : look.fur;
    for (const s of reaching ? [-1] : [-1, 1]) {
      fillEllipse(ctx, x0 + s * reach, p.y + width * 0.5, paw, paw * 0.8, 0, color);
    }
  }

  // The arm that reaches over the table, with its card.
  function drawReach(seat) {
    if (!isReaching(seat)) return;
    const { memory, angle, player } = seat;
    const at = toTable(memory, angle);
    if (!memory.empty) drawCard(cardBackImage(), flatMatrix(at.x, 0, at.z, angle + Math.PI), 4);
    // The hand holds the edge of the card that is on its player's side.
    const hold = CARD_H * 0.46;
    const hand = project(at.x + Math.sin(angle) * hold, 0.02, at.z + Math.cos(angle) * hold);
    const shoulder = project(
      seat.x + 0.17 * Math.cos(angle), 0.24, seat.z - 0.17 * Math.sin(angle),
    );
    drawArm(ctx, player.animal, shoulder, hand, 0.05 * hand.k, 0.13 * shoulder.k, 0.115 * hand.k);
  }

  function fitText(text, maxWidth) {
    if (ctx.measureText(text).width <= maxWidth) return text;
    let short = text;
    while (short.length > 1 && ctx.measureText(`${short}…`).width > maxWidth) short = short.slice(0, -1);
    return `${short.trimEnd()}…`;
  }

  function nameTagSize() {
    return Math.max(17, Math.min(26, W / 36 + 4, H * 0.045));
  }

  // Name and number of cards left, on a label in front of each player.
  function drawNameTags() {
    const room = seats.length > 4 && portrait ? W * 0.16 : Math.min(170, W * 0.3);
    // Many players on a phone: labels go up on their chest, where they
    // don't hide a neighbor.
    const crowded = seats.length > 5 && portrait;
    const r = crowded ? 1.13 : HAND_R;
    const size = crowded ? 15 : nameTagSize();
    const height = size * 1.55;
    ctx.font = `600 ${size}px ${FONT}`;
    const tags = seats.map((seat) => {
      const p = project(Math.sin(seat.angle) * r, crowded ? 0.08 : 0, Math.cos(seat.angle) * r);
      const shame = seat.player.shame > 0 ? ` 🙈${seat.player.shame}` : "";
      const label = fitText(seat.player.name, room) + shame;
      const width = ctx.measureText(label).width + height * 0.95 + size * 0.95;
      return { seat, label, width, x: p.x - width / 2, y: p.y + size * (crowded ? -1.4 : 0.35) };
    });
    // Players sit from left to right: push overlapping labels apart.
    for (let pass = 0; pass < 12; pass++) {
      tags.forEach((left, i) => {
        for (const right of tags.slice(i + 1)) {
          const overlap = left.x + left.width + 5 - right.x;
          if (overlap > 0 && Math.abs(left.y - right.y) < height + 3) {
            left.x -= overlap / 2;
            right.x += overlap / 2;
          }
        }
      });
      for (const tag of tags) tag.x = Math.max(6, Math.min(W - tag.width - 6, tag.x));
    }
    for (const tag of tags) drawNameTag(tag, size, height);
  }

  function drawNameTag({ seat, label, width, x, y }, size, height) {
    const badge = height * 0.95;
    ctx.textBaseline = "middle";
    ctx.textAlign = "left";
    ctx.font = `600 ${size}px ${FONT}`;
    ctx.fillStyle = COLORS.paper;
    roundedRect(ctx, x, y, width, height, 7);
    ctx.fill();
    ctx.fillStyle = COLORS.ink;
    ctx.fillText(label, x + size * 0.55, y + height / 2 + 1);

    const bx = x + width - badge / 2 - 3;
    roundedRect(ctx, bx - badge / 2 + 3, y + 4, badge - 6, height - 8, 5);
    ctx.fillStyle = COLORS.ink;
    ctx.fill();
    ctx.fillStyle = "#ffffff";
    ctx.textAlign = "center";
    ctx.font = `700 ${size * 0.92}px ${FONT}`;
    ctx.fillText(String(seat.player.cards_left), bx, y + height / 2 + 1);
  }

  function wrapText(text, maxWidth) {
    const lines = [""];
    // French puts a space before these: keep them with the previous word.
    for (const word of text.replace(/ ([!?:;»])/g, "\u00a0$1").split(/[ \n\t]+/)) {
      const last = lines[lines.length - 1];
      const longer = last ? `${last} ${word}` : word;
      if (!last || ctx.measureText(longer).width <= maxWidth) lines[lines.length - 1] = longer;
      else lines.push(word);
    }
    const shown = lines.slice(0, 3);
    if (lines.length > 3) shown[2] += "…";
    return shown.map((line) => fitText(line, maxWidth));
  }

  function drawBubble(seat) {
    const { bubble } = seat.memory;
    if (!bubble) return;
    if (time > bubble.until) {
      seat.memory.bubble = null;
      return;
    }
    const p = project(seat.x, HEAD_Y, seat.z);
    const head = HEAD * p.k;
    const size = bubble.big ? nameTagSize() * 1.7 : nameTagSize();
    ctx.font = `${bubble.big ? 800 : 600} ${size}px ${FONT}`;
    const lines = wrapText(bubble.text, Math.min(260, W * 0.5));
    const width = Math.max(...lines.map((l) => ctx.measureText(l).width)) + size * 1.1;
    const height = lines.length * size * 1.15 + size * 0.6;
    // Above the head, or beside it when the top of the screen is too close.
    let tipX = p.x;
    let tipY = p.y - head * 1.15;
    let x = p.x - width / 2;
    let y = tipY - 12 - height;
    const beside = y < (H < 480 ? 50 : 70);
    if (beside) {
      const side = p.x > W / 2 ? 1 : -1;
      tipX = p.x + side * head * 1.05;
      tipY = p.y;
      x = side > 0 ? tipX + 12 : tipX - 12 - width;
      y = tipY - height / 2;
    }
    x = Math.max(6, Math.min(W - width - 6, x));
    const pop = Math.min(1, (time - bubble.born) * 7);

    ctx.save();
    ctx.translate(tipX, tipY);
    ctx.scale(pop, pop);
    ctx.translate(-tipX, -tipY);
    ctx.fillStyle = COLORS.paper;
    ctx.beginPath();
    ctx.moveTo(tipX, tipY);
    if (beside) {
      const edge = tipX < x ? x + 2 : x + width - 2;
      ctx.lineTo(edge, tipY - 11);
      ctx.lineTo(edge, tipY + 11);
    } else {
      ctx.lineTo(Math.max(x + 14, tipX - 13), y + height - 2);
      ctx.lineTo(Math.min(x + width - 14, tipX + 13), y + height - 2);
    }
    ctx.fill();
    roundedRect(ctx, x, y, width, height, 10);
    ctx.fill();
    ctx.fillStyle = COLORS.ink;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    lines.forEach((line, i) => {
      ctx.fillText(line, x + width / 2, y + size * 0.9 + i * size * 1.15);
    });
    ctx.restore();
  }

  // ------------------------------------------------------------------
  // Your cards
  // ------------------------------------------------------------------

  function drawOwnHand(view, dt) {
    const { w, h } = handCardSize();
    const step = 1 - Math.exp(-13 * dt);
    const held = view.hand.filter((c) => c !== view.dragging && !c.playedAt);
    for (const c of held) {
      if (c.x === null) Object.assign(c, matCenter()); // dealt from the table
      const lift = c === view.hovered ? h * 0.16 : 0;
      c.x += (c.tx - c.x) * step;
      c.y += (c.ty - lift - c.y) * step;
      c.angle += (c.tangle - c.angle) * step;
      drawCard(cardFaceImage(c.value), uprightMatrix(c.x, c.y, w, c.angle), 4);
    }
    if (!view.hand.length) return;

    // Your own hands, holding the fan.
    const xs = held.map((c) => c.tx);
    const look = animalLook(view.animal);
    const color = look.dark && view.animal !== "tiger" ? look.dark : look.fur;
    const pushing = view.dragging || view.hand.some((c) => c.playedAt) || ownArm;
    for (const s of pushing ? [-1] : [-1, 1]) {
      if (!held.length) break;
      const x = s < 0 ? Math.min(...xs) - w * 0.5 : Math.max(...xs) + w * 0.5;
      ctx.save();
      ctx.translate(x, H - h * 0.05);
      ctx.rotate(s * -0.35);
      roundedRect(ctx, -w * 0.3, h * 0.12, w * 0.6, h * 0.5, w * 0.1);
      ctx.fillStyle = look.sweater;
      ctx.fill();
      fillEllipse(ctx, 0, h * 0.08, w * 0.24, h * 0.2, 0, color);
      for (const i of [-1, 0, 1]) {
        roundedRect(ctx, i * w * 0.15 - w * 0.075, -h * 0.17 + Math.abs(i) * h * 0.03, w * 0.15, h * 0.24, w * 0.075);
        ctx.fillStyle = color;
        ctx.fill();
        ctx.strokeStyle = "rgba(0, 0, 0, 0.25)";
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  // The card you are pushing. It lies down as soon as it leaves your hand:
  // from there on it is drawn exactly where the others see it.
  function drawOwnPush(view, dt) {
    const { w, h } = handCardSize();
    const shoulder = { x: Math.min(W + 10, W / 2 + w * 2.2), y: H + h * 0.35 };
    const card = view.dragging || view.hand.find((c) => c.playedAt);
    if (card) {
      const move = card.move || toMove(card);
      const at = toTable(move, Math.PI);
      const flat = flatMatrix(at.x, 0, at.z, 0);
      const upright = uprightMatrix(card.x, card.y, w, 0);
      const t = Math.min(1, move.progress / 0.08);
      const matrix = upright.map((v, i) => v + (flat[i] - v) * t);
      drawCard(cardFaceImage(card.value), matrix, 4 + (1 - t) * 8);
      const hand = {
        x: matrix[4] + matrix[2] * CARD_IMG_H * 0.46,
        y: matrix[5] + matrix[3] * CARD_IMG_H * 0.46,
      };
      drawArm(ctx, view.animal, shoulder, hand, -w * 0.25, w * 0.85, matrix[0] * CARD_IMG_W * 0.4);
    } else if (ownArm) {
      ownArm.t += dt * 3;
      if (ownArm.t >= 1) {
        ownArm = null;
        return;
      }
      const e = ownArm.t * ownArm.t;
      const hand = { x: ownArm.x + (shoulder.x - ownArm.x) * e, y: ownArm.y + (H + h * 0.2 - ownArm.y) * e };
      drawArm(ctx, view.animal, shoulder, hand, -w * 0.25, w * 0.85, w * 0.36);
    }
  }

  function matCenter() {
    const { x, y } = project(0, 0, 0);
    return { x, y };
  }

  // ------------------------------------------------------------------
  // Texts
  // ------------------------------------------------------------------

  function drawBigText(dt) {
    if (!bigText) return;
    bigText.t += dt;
    const c = matCenter();
    const pop = calmMotion.matches ? 1 : 1 + Math.max(0, 0.18 - bigText.t) * 2.4;
    const size = Math.min(200, W * 0.38, H * 0.3) * pop;
    ctx.font = `800 ${size}px ${FONT}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.lineJoin = "round";
    ctx.lineWidth = size * 0.14;
    ctx.strokeStyle = COLORS.ink;
    ctx.strokeText(bigText.text, W / 2, c.y);
    ctx.fillStyle = COLORS.paper;
    ctx.fillText(bigText.text, W / 2, c.y);
    if (bigText.t > bigText.seconds) bigText = null;
  }

  function showBigText(text, seconds) {
    bigText = { text, seconds, t: 0 };
  }

  function drawHint(text) {
    const size = Math.max(19, Math.min(28, W * 0.05));
    ctx.font = `700 ${size}px ${FONT}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const width = ctx.measureText(text).width + size * 1.4;
    const y = handTop() - size * 1.3;
    ctx.fillStyle = COLORS.accent;
    roundedRect(ctx, (W - width) / 2, y - size * 0.9, width, size * 1.8, 10);
    ctx.fill();
    ctx.fillStyle = COLORS.ink;
    ctx.fillText(text, W / 2, y + 1);
  }

  // ------------------------------------------------------------------
  // Frame
  // ------------------------------------------------------------------

  // Returns true when the size has changed: the hand must be laid out again.
  function resize() {
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    const changed = w !== W || h !== H;
    if (canvas.width !== Math.round(w * ratio) || canvas.height !== Math.round(h * ratio)) {
      canvas.width = Math.round(w * ratio);
      canvas.height = Math.round(h * ratio);
    }
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.imageSmoothingQuality = "high";
    W = w;
    H = h;
    if (changed) cam.f = 0;
    return changed;
  }

  function render(view, dt) {
    time += dt;
    placeSeats(view.others);
    aimCamera(dt);
    moveHands(view, dt);

    ctx.save();
    if (shake > 0) {
      shake = Math.max(0, shake - dt * 2);
      if (!calmMotion.matches) ctx.translate(Math.sin(time * 70) * 10 * shake, Math.cos(time * 57) * 7 * shake);
    }
    const farFirst = [...seats].sort((a, b) => b.z - a.z);
    const ready = (view.dragging && isOnPile(toMove(view.dragging)))
      || seats.some((s) => s.player.pushing && isOnPile(s.memory));
    drawRoom();
    for (const s of farFirst) drawPlayer(s, view);
    drawTable(ready);
    drawVignette();
    for (const s of farFirst) drawPlayerCards(s, view);
    drawNameTags();
    drawPile(dt);
    for (const s of farFirst) drawReach(s);
    if (view.hint) drawHint(view.hint);
    drawOwnHand(view, dt);
    drawOwnPush(view, dt);
    for (const s of farFirst) drawBubble(s);
    drawBigText(dt);
    ctx.restore();
  }

  // Where the pushed cards are drawn, by player: distance to the pile and
  // position seen from that player's seat. For checks between two screens.
  function pushedCards(view) {
    const own = view.dragging ? [[view.myId, toMove(view.dragging)]] : [];
    const others = seats.filter((s) => s.player.pushing).map((s) => [s.id, s.memory]);
    return Object.fromEntries([...own, ...others].map(([id, { progress, lateral }]) => {
      const at = toTable({ progress, lateral }, 0);
      return [id, { progress, lateral, distance: Math.hypot(at.x, at.z) }];
    }));
  }

  return {
    canvas,
    resize,
    render,
    handSlots,
    cardAt,
    matCenter,
    handCardSize,
    toMove,
    isOnPile,
    cardPlayed,
    syncPile,
    clearPile,
    setMoodForAll,
    say,
    showBigText,
    pushedCards,
    PLAY_PERCENT,
    shake: () => (shake = 1),
  };
})();
