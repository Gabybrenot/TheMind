"use strict";

// The table as seen from your chair: a small 3D scene projected onto a 2D
// canvas. World axes: x to the right, y up (0 = table top), z away from you.
// game.js owns the state of the game; this file only shows it.

const Table = (() => {
  const canvas = document.getElementById("game");
  const ctx = canvas.getContext("2d");
  const calmMotion = matchMedia("(prefers-reduced-motion: reduce)");

  const MAT_RADIUS = 0.46;
  const PILE_CARD_W = 0.36;
  const SEAT_GAP = 0.16; // from the edge of the table to a player
  const HEAD = 0.2; // radius of a character's head
  const HEAD_Y = 0.42; // height of its center above the table
  // The server carries sideways movement in the pixels of a 1200x900 screen
  // where the hand is 480 px away from the center of the table.
  const LATERAL_UNIT = 480;

  let W = 0;
  let H = 0;
  let seats = []; // other players: { id, x, z, ... }
  const seatMemory = new Map(); // id -> animation state that outlives a frame
  let pile = []; // cards on the table: { value, from, t, dx, dz, angle }
  let leaving = []; // cards being cleared away after a level
  let confetti = [];
  let floats = []; // short texts rising above the table
  let bigText = null;
  let shake = 0;
  let swayX = 0;
  let swayTarget = 0;
  let time = 0;

  // ------------------------------------------------------------------
  // Camera
  // ------------------------------------------------------------------

  const cam = { x: 0, y: 1, z: -2, sin: 0, cos: 1, f: 0, cx: 0, cy: 0 };
  let rx = 1.3; // half width and half depth of the table
  let rz = 1;
  let portrait = false;

  function rawProject(x, y, z, f, cx, cy, camX) {
    const dx = x - camX;
    const dy = y - cam.y;
    const dz = z - cam.z;
    const depth = Math.max(0.05, dz * cam.cos - dy * cam.sin);
    const k = f / depth;
    return { x: cx + dx * k, y: cy - (dy * cam.cos + dz * cam.sin) * k, k };
  }

  function project(x, y, z) {
    return rawProject(x, y, z, cam.f, cam.cx, cam.cy, cam.x);
  }

  // Screen box, for a zoom of 1, that has to stay visible.
  function sceneBox() {
    const box = { left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity };
    const include = (x, y, z) => {
      const p = rawProject(x, y, z, 1, 0, 0, 0);
      box.left = Math.min(box.left, p.x);
      box.right = Math.max(box.right, p.x);
      box.top = Math.min(box.top, p.y);
      box.bottom = Math.max(box.bottom, p.y);
    };
    for (const s of seats) {
      const z = Math.cos(s.angle) * (rz + SEAT_GAP);
      const x = Math.sin(s.angle) * (rx + SEAT_GAP);
      include(x - HEAD * 1.35, HEAD_Y + HEAD * 1.7, z);
      include(x + HEAD * 1.35, HEAD_Y + HEAD * 1.7, z);
    }
    for (const x of [-1, 1]) include(x * rx * 0.85, 0, rz * 0.5);
    include(0, HEAD_Y + HEAD * 1.7, rz + SEAT_GAP);
    include(0, 0, -MAT_RADIUS * 1.15);
    return box;
  }

  // Aim and zoom so that every player fits between the top of the screen
  // and your own cards. On an upright phone you look further down, at a
  // longer table, which leaves room for players along its sides.
  function aimCamera(dt) {
    const top = H < 480 ? 30 : 96;
    const bottom = handTop() - 8;
    const shape = Math.max(0, Math.min(1, (W / Math.max(1, bottom - top) - 0.7) / 0.9));
    portrait = shape < 0.35;
    rx = 0.86 + 0.5 * shape;
    cam.y = 2.7 - 1.45 * shape;
    cam.z = -2.5 + 0.35 * shape;
    const pitch = (50 - 24 * shape) * (Math.PI / 180);
    cam.sin = Math.sin(pitch);
    cam.cos = Math.cos(pitch);

    let box;
    let f;
    rz = 0.95;
    for (;;) {
      box = sceneBox();
      const fitWidth = (W - 16) / (box.right - box.left);
      const fitHeight = (bottom - top) / (box.bottom - box.top);
      f = Math.min(fitWidth, fitHeight);
      if (fitHeight < fitWidth * 1.03 || rz > 1 + 2.8 * (1 - shape)) break;
      rz += 0.08;
    }
    const spare = bottom - top - (box.bottom - box.top) * f;
    const target = {
      f,
      cx: W / 2 - ((box.left + box.right) / 2) * f,
      cy: top + spare * 0.5 - box.top * f,
    };
    const step = cam.f ? 1 - Math.exp(-7 * dt) : 1;
    for (const key of ["f", "cx", "cy"]) cam[key] += (target[key] - cam[key]) * step;

    for (const s of seats) {
      s.x = Math.sin(s.angle) * (rx + SEAT_GAP);
      s.z = Math.cos(s.angle) * (rz + SEAT_GAP);
    }
  }

  // Leaning a little to the side when the mouse moves gives depth.
  window.addEventListener("pointermove", (evt) => {
    if (evt.pointerType === "mouse") swayTarget = (evt.clientX / window.innerWidth - 0.5) * 0.3;
  });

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
  // Moving a card between a hand and the center of the table
  // ------------------------------------------------------------------

  function handAnchor() {
    return { x: W / 2, y: handBaseY() };
  }

  function matCenter() {
    return project(0, 0, 0);
  }

  function isOverMat(pos) {
    const c = matCenter();
    const ry = (project(0, 0, -MAT_RADIUS).y - project(0, 0, MAT_RADIUS).y) / 2;
    const dx = (pos.x - c.x) / (MAT_RADIUS * c.k * 1.2);
    const dy = (pos.y - c.y) / (ry * 1.25);
    return dx * dx + dy * dy <= 1;
  }

  // Your gesture as (progress, lateral): 0..1 along the way to the center,
  // and how far to the left of that line.
  function encodeMove(pos) {
    const from = handAnchor();
    const to = matCenter();
    const dist = Math.hypot(to.x - from.x, to.y - from.y) || 1;
    const fx = (to.x - from.x) / dist;
    const fy = (to.y - from.y) / dist;
    const px = pos.x - from.x;
    const py = pos.y - from.y;
    return {
      progress: Math.max(0, Math.min(1, (px * fx + py * fy) / dist)),
      lateral: ((px * fy - py * fx) * LATERAL_UNIT) / dist,
    };
  }

  // The same gesture made by someone else, from their own seat.
  function decodeMove(seat, progress, lateral) {
    const from = seatHand(seat);
    const dist = Math.hypot(from.x, from.z) || 1;
    const side = (lateral * dist) / LATERAL_UNIT;
    const fx = -from.x / dist;
    const fz = -from.z / dist;
    return {
      x: from.x * (1 - progress) - fz * side,
      y: 0.2 - 0.1 * progress,
      z: from.z * (1 - progress) + fx * side,
    };
  }

  // ------------------------------------------------------------------
  // Players around the table
  // ------------------------------------------------------------------

  const SPREAD = [0, 0, 36, 62, 72, 82, 90, 96]; // widest angle, by number of players

  function seatHand(seat) {
    return { x: seat.x * 0.84, y: 0.13, z: seat.z * 0.84 };
  }

  function placeSeats(others) {
    const n = others.length;
    seats = others.map((player, i) => {
      const spread = ((SPREAD[Math.min(n, 7)] + (portrait && n > 5 ? 10 : 0)) * Math.PI) / 180;
      const t = n > 1 ? (2 * i) / (n - 1) - 1 : 0; // -1 (left) to 1 (right)
      // On a long table, leave more room at the narrow far end.
      const angle = Math.sign(t) * Math.abs(t) ** (portrait ? 0.78 : 1) * spread;
      if (!seatMemory.has(player.id)) {
        seatMemory.set(player.id, {
          mood: null, moodUntil: 0, jump: 0, bubble: null,
          progress: 0, lateral: 0, blinkAt: 1 + Math.random() * 4,
        });
      }
      return {
        id: player.id,
        player,
        look: getCharacter(player.id),
        memory: seatMemory.get(player.id),
        angle,
        x: 0, // set by aimCamera
        z: 0,
      };
    });
  }

  function setMood(id, mood, seconds) {
    const memory = seatMemory.get(id);
    if (!memory) return;
    memory.mood = mood;
    memory.moodUntil = time + seconds;
    if (mood === "yay") memory.jump = 1;
  }

  function setMoodForAll(mood, seconds) {
    for (const s of seats) setMood(s.id, mood, seconds);
  }

  function say(id, text, seconds, big = false) {
    const memory = seatMemory.get(id);
    if (memory) memory.bubble = { text, until: time + seconds, born: time, big };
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
      dx: (random01(seed) - 0.5) * 0.16,
      dz: (random01(seed + 1) - 0.5) * 0.12,
      angle: (random01(seed + 2) - 0.5) * 0.5,
    });
  }

  function cardPlayed(value, playerId, screenPos) {
    const seat = seats.find((s) => s.id === playerId);
    if (seat) {
      const m = seat.memory;
      pushToPile(value, { world: decodeMove(seat, m.progress, m.lateral) });
      m.progress = m.lateral = 0;
      m.jump = 1;
      say(playerId, String(value), 1.6, true);
    } else {
      pushToPile(value, { screen: screenPos || handAnchor() });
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

  // A card lying on the table, squashed by the perspective.
  function drawFlatCard(img, x, y, z, angle, width) {
    const c = project(x, y, z);
    const hw = width / 2;
    const hh = (width * CARD_RATIO) / 2;
    const right = project(x + Math.cos(angle) * hw, y, z - Math.sin(angle) * hw);
    const down = project(x - Math.sin(angle) * hh, y, z - Math.cos(angle) * hh);
    ctx.save();
    ctx.transform(
      (right.x - c.x) / (CARD_IMG_W / 2), (right.y - c.y) / (CARD_IMG_W / 2),
      (down.x - c.x) / (CARD_IMG_H / 2), (down.y - c.y) / (CARD_IMG_H / 2),
      c.x, c.y,
    );
    if (img) {
      ctx.drawImage(img, -CARD_IMG_W / 2, -CARD_IMG_H / 2);
    } else {
      roundedRect(ctx, -CARD_IMG_W / 2, -CARD_IMG_H / 2, CARD_IMG_W, CARD_IMG_H, 40);
      ctx.fillStyle = "rgba(20, 22, 80, 0.22)";
      ctx.fill();
    }
    ctx.restore();
  }

  function drawUprightCard(img, x, y, width, angle, shadow) {
    const h = width * CARD_RATIO;
    ctx.save();
    ctx.translate(x, y);
    if (angle) ctx.rotate(angle);
    if (shadow) {
      ctx.fillStyle = "rgba(30, 25, 80, 0.18)";
      roundedRect(ctx, -width / 2 + shadow * 0.3, -h / 2 + shadow, width, h, width * 0.15);
      ctx.fill();
    }
    ctx.drawImage(img, -width / 2, -h / 2, width, h);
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
      drawFlatCard(cardFaceImage(c.value), c.dx + slide * (c.dx < 0 ? -1 : 1), 0.02, c.dz + slide * 0.4, c.angle + slide, PILE_CARD_W);
    }
    leaving = leaving.filter((c) => c.out < 1);

    pile.forEach((c, i) => {
      c.t = Math.min(1, c.t + dt * 3.4);
      const y = Math.min(i, 30) * 0.005;
      const e = easeOut(c.t);
      const img = cardFaceImage(c.value);
      if (c.t < 1 && c.from.screen) {
        const to = project(c.dx, y, c.dz);
        const { w } = handCardSize();
        const start = c.from.screen;
        drawUprightCard(img, start.x + (to.x - start.x) * e, start.y + (to.y - start.y) * e, w + (PILE_CARD_W * to.k - w) * e, -c.angle * e, 0);
        return;
      }
      const from = (c.from && c.from.world) || { x: c.dx, z: c.dz };
      const x = from.x + (c.dx - from.x) * e;
      const z = from.z + (c.dz - from.z) * e;
      drawFlatCard(null, x + 0.012, 0, z - 0.02, c.angle, PILE_CARD_W);
      drawFlatCard(img, x, y + Math.sin(c.t * Math.PI) * 0.25, z, c.angle, PILE_CARD_W);
    });
  }

  // ------------------------------------------------------------------
  // The room and the table
  // ------------------------------------------------------------------

  function drawRoom() {
    ctx.fillStyle = COLORS.wall;
    ctx.fillRect(-30, -30, W + 60, H + 60);

    const floorY = project(0, -0.35, rz + 1.6).y;
    const glow = Math.max(W, H) * 0.42;
    fillCircle(ctx, W / 2 - cam.x * 60, floorY - glow * 0.25, glow, COLORS.wallLight);

    ctx.fillStyle = COLORS.floor;
    ctx.fillRect(-30, floorY, W + 60, H - floorY + 60);
    ctx.fillStyle = COLORS.cream;
    ctx.fillRect(-30, floorY - 7, W + 60, 9);

    drawBunting();
  }

  function drawBunting() {
    const flags = Math.max(7, Math.round(W / 85));
    const size = Math.max(18, Math.min(34, W / 24));
    const span = (W + 40) / flags;
    const lineY = (x) => 4 + Math.sin(((x + 20) / (W + 40)) * Math.PI) * Math.min(46, H * 0.06);
    ctx.strokeStyle = COLORS.cream;
    ctx.lineWidth = 3;
    ctx.beginPath();
    for (let x = -20; x <= W + 20; x += 20) ctx.lineTo(x, lineY(x));
    ctx.stroke();
    const colors = [COLORS.coral, "#18b3c7", "#ffffff", "#8f62f0", "#38b96c", "#ff8cc0"];
    for (let i = 0; i < flags; i++) {
      const x = -20 + (i + 0.5) * span;
      const swing = calmMotion.matches ? 0 : Math.sin(time * 1.3 + i) * 2.5;
      ctx.fillStyle = colors[i % colors.length];
      ctx.beginPath();
      ctx.moveTo(x - size * 0.5, lineY(x - size * 0.5));
      ctx.lineTo(x + size * 0.5, lineY(x + size * 0.5));
      ctx.lineTo(x + swing, lineY(x) + size * 1.15);
      ctx.closePath();
      ctx.fill();
    }
  }

  // "near" is the depth of the half that is on your side, and "flare" how
  // much wider than an ellipse that half gets.
  function discPath(radiusX, radiusZ, near, flare, y) {
    ctx.beginPath();
    for (let i = 0; i < 96; i++) {
      const a = (i / 96) * Math.PI * 2;
      const far = Math.cos(a) > 0;
      const wide = far ? 1 : 1 + flare * Math.cos(a) ** 2;
      const p = project(Math.sin(a) * radiusX * wide, y, Math.cos(a) * (far ? radiusZ : near));
      ctx.lineTo(p.x, p.y);
    }
    ctx.closePath();
  }

  function drawTable(highlight) {
    // Your side comes all the way to you, below your cards.
    const near = -cam.z + 0.1;
    discPath(rx + 0.02, rz + 0.02, near + 0.02, 0.9, -0.12);
    ctx.fillStyle = COLORS.tableSide;
    ctx.fill();
    discPath(rx, rz, near, 0.9, 0);
    ctx.fillStyle = COLORS.tableRim;
    ctx.fill();
    discPath(rx - 0.09, rz - 0.09, near - 0.09, 0.9, 0);
    ctx.fillStyle = COLORS.tableTop;
    ctx.fill();

    const pulse = highlight ? 1.06 + Math.sin(time * 9) * 0.02 : 1;
    discPath(MAT_RADIUS * pulse, MAT_RADIUS * pulse, MAT_RADIUS * pulse, 0, 0);
    ctx.fillStyle = highlight ? COLORS.wall : COLORS.tableMat;
    ctx.fill();
    ctx.strokeStyle = highlight ? "#ffffff" : "rgba(255, 255, 255, 0.55)";
    ctx.lineWidth = highlight ? 6 : 3;
    ctx.stroke();
  }

  // ------------------------------------------------------------------
  // Drawing the players
  // ------------------------------------------------------------------

  function poseOf(seat, view) {
    const { player, memory } = seat;
    if (!player.connected) return { ...CALM, mood: "sleep" };
    let mood = "happy";
    if (time < memory.moodUntil) mood = memory.mood;
    else if (view.defeated) mood = "sad";
    else if (player.pushing) mood = "focus";

    if (time > memory.blinkAt + 0.13) memory.blinkAt = time + 2 + Math.random() * 4;
    // Everyone watches the card that is moving, or else the pile.
    let target = { x: 0, z: 0 };
    const mover = seats.find((s) => s.player.pushing && s !== seat);
    if (mover) target = decodeMove(mover, mover.memory.progress, mover.memory.lateral);
    return {
      mood,
      blink: time > memory.blinkAt,
      gazeX: Math.max(-1, Math.min(1, (target.x - seat.x) * 0.9)),
      gazeY: 0.55,
    };
  }

  function drawPlayer(seat, view, dt) {
    const { memory } = seat;
    memory.jump = Math.max(0, memory.jump - dt * 1.8);
    const hop = calmMotion.matches ? 0 : Math.abs(Math.sin(memory.jump * Math.PI * 2)) * 0.09 * memory.jump;
    const breath = calmMotion.matches ? 0 : Math.sin(time * 1.8 + seat.id * 1.7) * 0.008;
    const p = project(seat.x, HEAD_Y + hop + breath, seat.z);
    const size = HEAD * p.k;
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.scale(size, size);
    // Back of the chair.
    ctx.fillStyle = COLORS.tableSide;
    roundedRect(ctx, -1.22, 0.1, 2.44, 3.6, 0.5);
    ctx.fill();
    ctx.fillStyle = COLORS.cream;
    roundedRect(ctx, -1.22, 0, 2.44, 3.6, 0.5);
    ctx.fill();
    if (!seat.player.connected) ctx.globalAlpha = 0.75;
    drawCharacter(ctx, seat.look, poseOf(seat, view));
    ctx.restore();

    if (!seat.player.connected) {
      ctx.fillStyle = COLORS.ink;
      ctx.textAlign = "left";
      ctx.font = `700 ${Math.max(20, size * 0.7)}px ${FONT}`;
      ctx.fillText("Zzz", p.x + size * 0.8, p.y - size * 0.8 + Math.sin(time * 2) * 3);
    }
  }

  // The cards a player holds at the edge of the table, faces hidden until
  // a lost game reveals them.
  function drawPlayerCards(seat, view) {
    const { player } = seat;
    const at = seatHand(seat);
    const p = project(at.x, at.y, at.z);
    const width = 0.17 * p.k;
    const revealed = view.revealed.get(player.id);
    const count = revealed ? revealed.length : player.cards_left - (player.pushing ? 1 : 0);
    const spread = Math.min(width * 0.5, (width * 2) / Math.max(1, count - 1));
    for (let i = 0; i < count; i++) {
      const offset = i - (count - 1) / 2;
      const tilt = (offset / Math.max(count, 3)) * 0.6;
      drawUprightCard(
        revealed ? cardFaceImage(revealed[i]) : cardBackImage(),
        p.x + offset * spread, p.y + Math.abs(tilt) * width * 0.45, width, tilt, 0,
      );
    }
    const paw = 0.055 * p.k;
    const reach = (Math.max(0, count - 1) / 2) * spread + width * 0.42;
    const color = seat.look.kind === "panda" ? seat.look.dark : seat.look.color;
    for (const s of [-1, 1]) {
      fillEllipse(ctx, p.x + s * reach, p.y + width * 0.42, paw, paw * 0.85, 0, color);
    }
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
    const size = nameTagSize();
    const height = size * 1.55;
    const room = seats.length > 4 && portrait ? W * 0.16 : Math.min(170, W * 0.3);
    const crowded = seats.length > 5 && portrait;
    ctx.font = `600 ${size}px ${FONT}`;
    const tags = seats.map((seat) => {
      const at = seatHand(seat);
      const p = project(at.x, 0, at.z);
      const shame = seat.player.shame > 0 ? ` 🙈${seat.player.shame}` : "";
      const label = fitText(seat.player.name, room) + shame;
      const width = ctx.measureText(label).width + height * 0.95 + size * 0.95;
      return { seat, label, width, x: p.x - width / 2, y: p.y + size * (crowded ? -0.4 : 0.35) };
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
    ctx.fillStyle = "rgba(20, 22, 80, 0.25)";
    roundedRect(ctx, x, y + 4, width, height, height / 2);
    ctx.fill();
    ctx.fillStyle = "#ffffff";
    roundedRect(ctx, x, y, width, height, height / 2);
    ctx.fill();
    ctx.fillStyle = COLORS.ink;
    ctx.fillText(label, x + size * 0.55, y + height / 2 + 1);

    const bx = x + width - badge / 2 - 3;
    fillCircle(ctx, bx, y + height / 2, badge / 2 - 2, seat.look.dark);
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
    ctx.font = `${bubble.big ? 700 : 500} ${size}px ${FONT}`;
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
    ctx.fillStyle = "#ffffff";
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
    roundedRect(ctx, x, y, width, height, size * 0.7);
    ctx.fill();
    ctx.fillStyle = bubble.big ? cardColor(Number(bubble.text)) : COLORS.ink;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    lines.forEach((line, i) => {
      ctx.fillText(line, x + width / 2, y + size * 0.9 + i * size * 1.15);
    });
    ctx.restore();
  }

  function drawMovingCard(seat, dt) {
    const { player, memory } = seat;
    // Smooths out the network's rhythm.
    const step = 1 - Math.exp(-18 * dt);
    memory.progress += ((player.pushing ? player.progress : 0) - memory.progress) * step;
    memory.lateral += ((player.pushing ? player.lateral || 0 : 0) - memory.lateral) * step;
    if (!player.pushing) return;
    const at = decodeMove(seat, memory.progress, memory.lateral);
    drawFlatCard(null, at.x, 0, at.z - 0.03, 0, 0.26);
    drawFlatCard(cardBackImage(), at.x, at.y, at.z, 0, 0.26);
  }

  // ------------------------------------------------------------------
  // Your cards
  // ------------------------------------------------------------------

  function drawOwnHand(view, dt) {
    const { w, h } = handCardSize();
    const step = 1 - Math.exp(-13 * dt);
    for (const c of view.hand) {
      if (c === view.dragging || c.playedAt) continue;
      if (c.x === null) Object.assign(c, matCenter()); // dealt from the table
      const lift = c === view.hovered ? h * 0.16 : 0;
      c.x += (c.tx - c.x) * step;
      c.y += (c.ty - lift - c.y) * step;
      c.angle += (c.tangle - c.angle) * step;
      drawUprightCard(cardFaceImage(c.value), c.x, c.y, w, c.angle, 5);
    }
    if (!view.hand.length) return;

    // Your own paws, holding the fan.
    const xs = view.hand.filter((c) => c !== view.dragging && !c.playedAt).map((c) => c.tx);
    const left = xs.length ? Math.min(...xs) : W / 2;
    const right = xs.length ? Math.max(...xs) : W / 2;
    const look = getCharacter(view.myId);
    const color = look.kind === "panda" ? look.dark : look.color;
    for (const [s, x] of [[-1, left - w * 0.5], [1, right + w * 0.5]]) {
      ctx.save();
      ctx.translate(x, H - h * 0.05);
      ctx.rotate(s * -0.35);
      fillEllipse(ctx, 0, h * 0.18, w * 0.26, h * 0.34, 0, color);
      for (const i of [-1, 0, 1]) fillEllipse(ctx, i * w * 0.15, -h * 0.1 + Math.abs(i) * h * 0.03, w * 0.1, h * 0.09, 0, color);
      ctx.restore();
    }
  }

  function drawDraggedCard(view) {
    const card = view.dragging || view.hand.find((c) => c.playedAt);
    if (!card) return;
    // Gets smaller on its way to the table, as it moves away from you.
    const { w } = handCardSize();
    const { progress } = encodeMove(card);
    const tableW = PILE_CARD_W * matCenter().k;
    drawUprightCard(cardFaceImage(card.value), card.x, card.y, w + (tableW - w) * progress * 0.8, card.angle, 14);
  }

  // ------------------------------------------------------------------
  // Effects
  // ------------------------------------------------------------------

  function throwConfetti(amount) {
    if (calmMotion.matches) return;
    for (let i = 0; i < amount; i++) {
      confetti.push({
        x: W * Math.random(), y: -20 - Math.random() * H * 0.4,
        vx: (Math.random() - 0.5) * 90, vy: 170 + Math.random() * 200,
        spin: Math.random() * 6, color: CARD_COLORS[i % CARD_COLORS.length],
        size: 8 + Math.random() * 9,
      });
    }
  }

  function drawConfetti(dt) {
    for (const p of confetti) {
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.spin += dt * 5;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.spin);
      ctx.scale(1, Math.cos(p.spin * 1.7));
      ctx.fillStyle = p.color;
      ctx.fillRect(-p.size / 2, -p.size / 3, p.size, p.size * 0.66);
      ctx.restore();
    }
    confetti = confetti.filter((p) => p.y < H + 20);
  }

  function floatText(text, color) {
    if (H < 480) return; // no free space between the pile and your cards
    floats.push({ text, color, t: 0 });
  }

  function outlinedText(text, x, y, size, color) {
    ctx.font = `700 ${size}px ${FONT}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.lineJoin = "round";
    ctx.lineWidth = size * 0.2;
    ctx.strokeStyle = "#ffffff";
    ctx.strokeText(text, x, y);
    ctx.fillStyle = color;
    ctx.fillText(text, x, y);
  }

  function drawTexts(dt) {
    const c = matCenter();
    const below = Math.min(handTop() - 24, project(0, 0, -MAT_RADIUS).y + 60);
    for (const f of floats) {
      f.t += dt / 1.3;
      ctx.globalAlpha = Math.max(0, Math.min(1, (1 - f.t) * 3));
      outlinedText(f.text, W / 2, below - easeOut(Math.min(1, f.t)) * 30, Math.min(58, W * 0.11), f.color);
      ctx.globalAlpha = 1;
    }
    floats = floats.filter((f) => f.t < 1);

    if (bigText) {
      bigText.t += dt;
      const pop = calmMotion.matches ? 1 : 1 + Math.max(0, 0.25 - bigText.t) * 2.4;
      outlinedText(bigText.text, W / 2, c.y, Math.min(190, W * 0.36, H * 0.3) * pop, bigText.color);
      if (bigText.t > bigText.seconds) bigText = null;
    }
  }

  function showBigText(text, seconds, color) {
    bigText = { text, seconds, color, t: 0 };
  }

  function drawHint(text) {
    const size = Math.max(20, Math.min(28, W * 0.055));
    ctx.font = `600 ${size}px ${FONT}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const width = ctx.measureText(text).width + size * 1.6;
    const y = handTop() - size * 1.2 + (calmMotion.matches ? 0 : Math.sin(time * 4) * 4);
    ctx.fillStyle = COLORS.wall;
    roundedRect(ctx, (W - width) / 2, y - size, width, size * 2, size);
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
    const idle = calmMotion.matches ? 0 : Math.sin(time * 0.5) * 0.02;
    swayX += ((calmMotion.matches ? 0 : swayTarget) - swayX) * Math.min(1, dt * 4);
    cam.x = swayX + idle;

    ctx.save();
    if (shake > 0) {
      shake = Math.max(0, shake - dt * 2);
      if (!calmMotion.matches) ctx.translate(Math.sin(time * 70) * 12 * shake, Math.cos(time * 57) * 8 * shake);
    }
    const farFirst = [...seats].sort((a, b) => b.z - a.z);
    drawRoom();
    for (const s of farFirst) drawPlayer(s, view, dt);
    drawTable(view.dragging && isOverMat(view.dragging));
    for (const s of farFirst) drawPlayerCards(s, view);
    drawPile(dt);
    drawNameTags();
    for (const s of farFirst) drawMovingCard(s, dt);
    if (view.hint) drawHint(view.hint);
    drawOwnHand(view, dt);
    drawDraggedCard(view);
    for (const s of farFirst) drawBubble(s);
    drawTexts(dt);
    drawConfetti(dt);
    ctx.restore();
  }

  return {
    canvas,
    resize,
    render,
    handSlots,
    cardAt,
    handAnchor,
    matCenter,
    handCardSize,
    isOverMat,
    encodeMove,
    cardPlayed,
    syncPile,
    clearPile,
    setMood,
    setMoodForAll,
    say,
    floatText,
    showBigText,
    throwConfetti,
    shake: () => (shake = 1),
  };
})();
