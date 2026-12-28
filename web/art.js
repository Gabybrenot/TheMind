"use strict";

// Drawings that don't depend on the game: colors, cards and characters.
// Everything is drawn in code, so there are no image files to load.

const FONT = '"Fredoka", system-ui, sans-serif';

const COLORS = {
  ink: "#23235b",
  cream: "#fff4dc",
  wall: "#ffc93c",
  wallLight: "#ffd766",
  floor: "#f59a4a",
  tableTop: "#3b5bdb",
  tableMat: "#5476f0",
  tableRim: "#fff4dc",
  tableSide: "#e2bd86",
  coral: "#ff6457",
};

// Card color by tens: 1-10, 11-20, ... 91-100.
const CARD_COLORS = [
  "#2f6bff", "#0a8fd4", "#009c94", "#2a9d4e", "#7a9400",
  "#cf8500", "#ee6a17", "#ea4138", "#df3585", "#9245e0",
];

function cardColor(value) {
  return CARD_COLORS[Math.min(9, Math.floor((value - 1) / 10))];
}

// --------------------------------------------------------------------
// Cards
// --------------------------------------------------------------------

const CARD_IMG_W = 260;
const CARD_IMG_H = 368;
const CARD_RATIO = CARD_IMG_H / CARD_IMG_W;

function roundedRect(c, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  c.beginPath();
  c.moveTo(x + radius, y);
  c.arcTo(x + w, y, x + w, y + h, radius);
  c.arcTo(x + w, y + h, x, y + h, radius);
  c.arcTo(x, y + h, x, y, radius);
  c.arcTo(x, y, x + w, y, radius);
  c.closePath();
}

function circle(c, x, y, r) {
  c.beginPath();
  c.arc(x, y, r, 0, Math.PI * 2);
}

function blankCard(fill) {
  const img = document.createElement("canvas");
  img.width = CARD_IMG_W;
  img.height = CARD_IMG_H;
  const c = img.getContext("2d");
  // Thin darker edge: keeps overlapping white borders apart.
  roundedRect(c, 0, 0, CARD_IMG_W, CARD_IMG_H, 40);
  c.fillStyle = "#cfd3ea";
  c.fill();
  roundedRect(c, 3, 3, CARD_IMG_W - 6, CARD_IMG_H - 6, 37);
  c.fillStyle = "#ffffff";
  c.fill();
  roundedRect(c, 16, 16, CARD_IMG_W - 32, CARD_IMG_H - 32, 26);
  c.fillStyle = fill;
  c.fill();
  c.clip();
  return { img, c };
}

function makeCardFace(value) {
  const { img, c } = blankCard(cardColor(value));
  c.fillStyle = "rgba(255, 255, 255, 0.14)";
  circle(c, CARD_IMG_W / 2, CARD_IMG_H * 0.56, 98);
  c.fill();

  c.fillStyle = "#ffffff";
  c.textAlign = "center";
  c.textBaseline = "middle";
  c.font = `700 ${value === 100 ? 112 : 148}px ${FONT}`;
  c.fillText(String(value), CARD_IMG_W / 2, CARD_IMG_H * 0.57);

  c.font = `700 62px ${FONT}`;
  c.textAlign = "left";
  c.fillText(String(value), 30, 58);
  return img;
}

function makeCardBack() {
  const { img, c } = blankCard(COLORS.coral);
  const x = CARD_IMG_W / 2;
  const y = CARD_IMG_H / 2;
  c.fillStyle = "rgba(255, 255, 255, 0.2)";
  for (const [dx, dy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
    circle(c, x + dx * 114, y + dy * 168, 62);
    c.fill();
  }
  // A little sun with its eyes closed, concentrating.
  c.fillStyle = COLORS.wall;
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2;
    circle(c, x + Math.cos(a) * 66, y + Math.sin(a) * 66, 17);
    c.fill();
  }
  circle(c, x, y, 66);
  c.fill();
  c.strokeStyle = COLORS.ink;
  c.lineWidth = 9;
  c.lineCap = "round";
  for (const dx of [-25, 25]) {
    c.beginPath();
    c.arc(x + dx, y - 10, 13, 0.15 * Math.PI, 0.85 * Math.PI);
    c.stroke();
  }
  c.beginPath();
  c.arc(x, y + 14, 18, 0.15 * Math.PI, 0.85 * Math.PI);
  c.stroke();
  return img;
}

const cardFaces = new Map();
let cardBack = null;

function cardFaceImage(value) {
  if (!cardFaces.has(value)) cardFaces.set(value, makeCardFace(value));
  return cardFaces.get(value);
}

function cardBackImage() {
  if (!cardBack) cardBack = makeCardBack();
  return cardBack;
}

// --------------------------------------------------------------------
// Characters
// --------------------------------------------------------------------

const CHARACTERS = [
  { kind: "cat", color: "#ff6457", dark: "#d9443a" },
  { kind: "frog", color: "#38b96c", dark: "#24914f" },
  { kind: "bear", color: "#8f62f0", dark: "#6d42cc" },
  { kind: "bunny", color: "#ff8cc0", dark: "#e0629d" },
  { kind: "alien", color: "#18b3c7", dark: "#0c8b9c" },
  { kind: "panda", color: "#f6f7ff", dark: "#34346b" },
  { kind: "chick", color: "#ff8a2b", dark: "#d9660c" },
  { kind: "dragon", color: "#93c02a", dark: "#6b9212" },
];

// Everyone sees the same character for the same player, without the server
// having to know about it: ids and the order of players are shared.
let characterOf = new Map();

function assignCharacters(players) {
  characterOf = new Map();
  const taken = new Set();
  for (const p of players) {
    let index = (p.id - 1) % CHARACTERS.length;
    while (taken.has(index) && taken.size < CHARACTERS.length) index = (index + 1) % CHARACTERS.length;
    taken.add(index);
    characterOf.set(p.id, CHARACTERS[index]);
  }
}

function getCharacter(id) {
  return characterOf.get(id) || CHARACTERS[0];
}

function fillCircle(c, x, y, r, color) {
  c.fillStyle = color;
  circle(c, x, y, r);
  c.fill();
}

function fillEllipse(c, x, y, rx, ry, angle, color) {
  c.fillStyle = color;
  c.beginPath();
  c.ellipse(x, y, rx, ry, angle, 0, Math.PI * 2);
  c.fill();
}

function drawEars(c, look) {
  const { kind, color, dark } = look;
  for (const s of [-1, 1]) {
    if (kind === "cat") {
      c.lineJoin = "round";
      c.lineWidth = 0.18;
      for (const [fill, k] of [[color, 1], [dark, 0.45]]) {
        c.fillStyle = c.strokeStyle = fill;
        c.beginPath();
        c.moveTo(s * (0.62 - 0.27 * k), -0.92 + 0.12 * k);
        c.lineTo(s * 0.8, -0.95 - 0.32 * k);
        c.lineTo(s * (0.72 + 0.2 * k), -0.85 + 0.38 * k);
        c.closePath();
        c.fill();
        c.stroke();
      }
    } else if (kind === "frog") {
      fillCircle(c, s * 0.52, -0.82, 0.36, color);
    } else if (kind === "bear" || kind === "panda") {
      fillCircle(c, s * 0.74, -0.74, 0.34, kind === "panda" ? dark : color);
      if (kind === "bear") fillCircle(c, s * 0.74, -0.74, 0.18, dark);
    } else if (kind === "bunny") {
      fillEllipse(c, s * 0.42, -1.3, 0.24, 0.66, s * 0.16, color);
      fillEllipse(c, s * 0.42, -1.3, 0.11, 0.46, s * 0.16, dark);
    } else if (kind === "alien") {
      c.strokeStyle = dark;
      c.lineWidth = 0.1;
      c.beginPath();
      c.moveTo(s * 0.3, -0.8);
      c.quadraticCurveTo(s * 0.35, -1.25, s * 0.6, -1.38);
      c.stroke();
      fillCircle(c, s * 0.62, -1.4, 0.17, COLORS.coral);
    } else if (kind === "dragon") {
      c.fillStyle = COLORS.cream;
      c.beginPath();
      c.moveTo(s * 0.32, -0.88);
      c.quadraticCurveTo(s * 0.5, -1.15, s * 0.78, -1.32);
      c.quadraticCurveTo(s * 0.92, -0.95, s * 0.72, -0.6);
      c.fill();
    }
  }
  if (kind === "chick") {
    fillEllipse(c, -0.2, -1.06, 0.13, 0.3, -0.5, color);
    fillEllipse(c, 0.02, -1.14, 0.14, 0.34, 0, color);
    fillEllipse(c, 0.24, -1.06, 0.13, 0.3, 0.5, color);
  }
}

function drawFace(c, look, pose) {
  const { mood, blink, gazeX, gazeY } = pose;
  const { kind, dark } = look;
  const eyeY = kind === "frog" ? -0.78 : -0.08;
  const eyeX = kind === "frog" ? 0.52 : 0.38;
  c.lineCap = "round";

  for (const s of [-1, 1]) {
    const x = s * eyeX;
    if (kind === "panda") fillEllipse(c, x, eyeY + 0.03, 0.27, 0.32, s * 0.4, dark);
    fillEllipse(c, s * 0.62, 0.24, 0.16, 0.11, 0, "rgba(255, 70, 90, 0.32)");

    if (mood === "sleep" || blink) {
      c.strokeStyle = kind === "panda" ? "#ffffff" : COLORS.ink;
      c.lineWidth = 0.08;
      c.beginPath();
      c.arc(x, eyeY - 0.04, 0.14, 0.15 * Math.PI, 0.85 * Math.PI);
      c.stroke();
      continue;
    }
    const big = mood === "shock" ? 1.25 : 1;
    fillEllipse(c, x, eyeY, 0.2 * big, 0.23 * big, 0, "#ffffff");
    fillCircle(c, x + gazeX * 0.08, eyeY + gazeY * 0.09, mood === "shock" ? 0.09 : 0.135, COLORS.ink);
    if (mood !== "shock") {
      fillCircle(c, x + gazeX * 0.08 + 0.045, eyeY + gazeY * 0.09 - 0.05, 0.045, "#ffffff");
    }
  }

  c.strokeStyle = c.fillStyle = COLORS.ink;
  c.lineWidth = 0.08;
  if (kind === "chick") {
    c.fillStyle = COLORS.wallLight;
    const open = mood === "yay" || mood === "shock" ? 0.2 : 0.1;
    c.beginPath();
    c.moveTo(-0.2, 0.22);
    c.quadraticCurveTo(0, 0.06, 0.2, 0.22);
    c.quadraticCurveTo(0, 0.3 + open, -0.2, 0.22);
    c.fill();
    return;
  }
  c.beginPath();
  if (mood === "yay") {
    c.arc(0, 0.2, 0.28, 0, Math.PI);
    c.closePath();
    c.fill();
    fillEllipse(c, 0, 0.39, 0.15, 0.08, 0, COLORS.coral);
  } else if (mood === "shock") {
    c.ellipse(0, 0.4, 0.13, 0.17, 0, 0, Math.PI * 2);
    c.fill();
  } else if (mood === "sad") {
    c.arc(0, 0.54, 0.2, 1.2 * Math.PI, 1.8 * Math.PI);
    c.stroke();
  } else if (mood === "focus") {
    c.moveTo(-0.12, 0.36);
    c.lineTo(0.12, 0.36);
    c.stroke();
  } else {
    c.arc(0, 0.18, 0.22, 0.15 * Math.PI, 0.85 * Math.PI);
    c.stroke();
  }
}

const CALM = { mood: "happy", blink: false, gazeX: 0, gazeY: 0 };

// The head has a radius of 1 and is centered on the origin; the body goes
// down to y = 3.
function drawCharacter(c, look, pose = CALM, withBody = true) {
  if (withBody) {
    c.fillStyle = look.kind === "panda" ? look.dark : look.color;
    roundedRect(c, -0.92, 0.62, 1.84, 2.6, 0.8);
    c.fill();
    fillEllipse(c, 0, 1.75, 0.55, 0.75, 0, "rgba(255, 255, 255, 0.35)");
  }
  drawEars(c, look);
  // Slightly wider than tall: rounder and cuter than a plain circle.
  fillEllipse(c, 0, 0, 1.08, 0.98, 0, look.color);
  drawFace(c, look, pose);
}

const portraits = new Map();

// Head only, as an image for the HTML parts of the page.
function portraitUrl(look, mood = "happy") {
  const key = `${look.kind}-${mood}`;
  if (!portraits.has(key)) {
    const img = document.createElement("canvas");
    img.width = img.height = 160;
    const c = img.getContext("2d");
    const size = look.kind === "bunny" ? 50 : 58;
    c.translate(80, look.kind === "bunny" ? 105 : 94);
    c.scale(size, size);
    drawCharacter(c, look, { ...CALM, mood }, false);
    portraits.set(key, img.toDataURL());
  }
  return portraits.get(key);
}
