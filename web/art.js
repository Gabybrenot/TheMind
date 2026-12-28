"use strict";

// Drawings that don't depend on the game: colors, logo, cards and animals.
// Everything is drawn in code, so there are no image files to load.

const FONT = '"Bricolage", system-ui, sans-serif';

const COLORS = {
  ink: "#14222b",
  paper: "#f5f5f0",
  wall: "#23958d",
  wallSide: "#1b7f79",
  floor: "#125e5b",
  skirting: "#0f514e",
  table: "#c8402f",
  tableRing: "#db6250",
  tableRim: "#a73022",
  tableSide: "#74190f",
  accent: "#ffc145",
};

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

function fillEllipse(c, x, y, rx, ry, angle, color) {
  c.fillStyle = color;
  c.beginPath();
  c.ellipse(x, y, rx, ry, angle, 0, Math.PI * 2);
  c.fill();
}

function fillCircle(c, x, y, r, color) {
  fillEllipse(c, x, y, r, r, 0, color);
}

// --------------------------------------------------------------------
// Logo: small brains in a circle, thinking as one
// --------------------------------------------------------------------

// One brain, about 2 units wide, seen from above.
function drawBrain(c, color, background) {
  for (const s of [-1, 1]) {
    for (const [x, y, r] of [[0.36, -0.52, 0.36], [0.68, -0.2, 0.36], [0.72, 0.22, 0.34], [0.4, 0.54, 0.36], [0.35, 0, 0.42]]) {
      fillCircle(c, s * x, y, r, color);
    }
  }
  c.strokeStyle = background;
  c.lineCap = "round";
  c.lineWidth = 0.08;
  c.beginPath();
  c.moveTo(0, -0.95);
  c.lineTo(0, 0.95);
  c.stroke();
  c.lineWidth = 0.13;
  c.beginPath();
  for (const s of [-1, 1]) {
    c.moveTo(s * 0.98, -0.02);
    c.quadraticCurveTo(s * 0.6, -0.12, s * 0.44, 0.14);
    c.moveTo(s * 0.62, -0.62);
    c.quadraticCurveTo(s * 0.3, -0.52, s * 0.36, -0.24);
    c.moveTo(s * 0.62, 0.66);
    c.quadraticCurveTo(s * 0.34, 0.66, s * 0.3, 0.44);
  }
  c.stroke();
}

// Fits in a circle of radius 1.
function drawLogo(c, color, background) {
  const count = 8;
  for (let i = 0; i < count; i++) {
    c.save();
    c.rotate((i / count) * Math.PI * 2);
    c.translate(0, -0.73);
    c.scale(0.222, 0.262);
    drawBrain(c, color, background);
    c.restore();
  }
}

// --------------------------------------------------------------------
// Cards: all the same, only the number changes
// --------------------------------------------------------------------

const CARD_IMG_W = 260;
const CARD_IMG_H = 368;
const CARD_RATIO = CARD_IMG_H / CARD_IMG_W;

function blankCard(fill, edge) {
  const img = document.createElement("canvas");
  img.width = CARD_IMG_W;
  img.height = CARD_IMG_H;
  const c = img.getContext("2d");
  roundedRect(c, 0, 0, CARD_IMG_W, CARD_IMG_H, 26);
  c.fillStyle = edge;
  c.fill();
  roundedRect(c, 4, 4, CARD_IMG_W - 8, CARD_IMG_H - 8, 22);
  c.fillStyle = fill;
  c.fill();
  return { img, c };
}

function makeCardFace(value) {
  const { img, c } = blankCard(COLORS.paper, "#b9bdb9");
  c.fillStyle = COLORS.ink;
  c.textAlign = "center";
  c.textBaseline = "middle";
  c.font = `800 ${value === 100 ? 124 : 168}px ${FONT}`;
  c.fillText(String(value), CARD_IMG_W / 2, CARD_IMG_H * 0.55);
  c.font = `800 60px ${FONT}`;
  c.textAlign = "left";
  c.fillText(String(value), 22, 46);
  return img;
}

function makeCardBack() {
  const { img, c } = blankCard(COLORS.ink, "#3d505b");
  c.translate(CARD_IMG_W / 2, CARD_IMG_H / 2);
  c.scale(104, 104);
  drawLogo(c, COLORS.paper, COLORS.ink);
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
// Animals
// --------------------------------------------------------------------

// fur, a darker shade for half of the face, a light part, and the sweater.
const ANIMALS = {
  cat: { name: "Cat", fur: "#5d6672", shade: "#4c545f", light: "#eceae4", sweater: "#f0b63c", gear: "band", gearColor: "#e9e6dc" },
  fox: { name: "Fox", fur: "#e07a35", shade: "#c96526", light: "#f7ebdc", sweater: "#24333d", gear: "headset", gearColor: "#14222b" },
  bear: { name: "Bear", fur: "#8a5a3c", shade: "#754a30", light: "#d3a982", sweater: "#e6e2d6", gear: "visor", gearColor: "#1f7a4a" },
  rabbit: { name: "Rabbit", fur: "#d9d3ca", shade: "#c3bbb0", light: "#f6f3ee", sweater: "#3c4f8f", gear: "band", gearColor: "#c8402f" },
  panda: { name: "Panda", fur: "#f1f0ea", shade: "#dad9d1", light: "#ffffff", sweater: "#7a3344", gear: "headset", gearColor: "#c8402f", dark: "#23272c" },
  frog: { name: "Frog", fur: "#6fa03c", shade: "#5b8730", light: "#cfdf9d", sweater: "#2b2f48", gear: "visor", gearColor: "#ffc145" },
  owl: { name: "Owl", fur: "#7d6349", shade: "#695139", light: "#e8d6b8", sweater: "#3d2c4c", gear: "none" },
  koala: { name: "Koala", fur: "#98a3ab", shade: "#818d96", light: "#dfe3e4", sweater: "#c65b3a", gear: "band", gearColor: "#23307a" },
  tiger: { name: "Tiger", fur: "#eb9a34", shade: "#d58424", light: "#faf0dd", sweater: "#1d3b35", gear: "headset", gearColor: "#f5f5f0", dark: "#2b1f1a" },
  raccoon: { name: "Raccoon", fur: "#8b8d92", shade: "#75777d", light: "#e9e8e3", sweater: "#a8842c", gear: "visor", gearColor: "#c8402f", dark: "#2c3036" },
  penguin: { name: "Penguin", fur: "#2a3442", shade: "#1f2833", light: "#f4f3ec", sweater: "#8c98a3", gear: "none", beak: "#f0a02c" },
  pig: { name: "Pig", fur: "#e8a39a", shade: "#d88d84", light: "#f4c4bb", sweater: "#3b4a2f", gear: "band", gearColor: "#14222b" },
};

function animalLook(key) {
  return ANIMALS[key] || ANIMALS.cat;
}

// Head outline: wide at the cheeks; "chin" is how narrow it gets below.
function headPath(c, { top = 0.78, cheek = 1, chin = 0.62, cheekY = 0.12, height = 0.95 } = {}) {
  c.beginPath();
  c.moveTo(0, -0.86);
  c.bezierCurveTo(top * 0.75, -0.88, cheek * 0.96, -0.6, cheek, cheekY);
  c.bezierCurveTo(cheek * 1.02, 0.55, chin * 0.95, height, 0, height);
  c.bezierCurveTo(-chin * 0.95, height, -cheek * 1.02, 0.55, -cheek, cheekY);
  c.bezierCurveTo(-cheek * 0.96, -0.6, -top * 0.75, -0.88, 0, -0.86);
  c.closePath();
}

const HEADS = {
  fox: { cheek: 1.02, chin: 0.3, cheekY: 0.08, height: 1.02 },
  raccoon: { cheek: 1.08, chin: 0.42, cheekY: 0.16, height: 0.96 },
  cat: { cheek: 0.98, chin: 0.72, height: 0.86 },
  rabbit: { cheek: 0.86, chin: 0.68, height: 0.98 },
  bear: { cheek: 1, chin: 0.9, height: 0.92 },
  panda: { cheek: 1.06, chin: 0.92, height: 0.9 },
  frog: { cheek: 1.12, chin: 0.98, cheekY: 0.24, height: 0.8 },
  owl: { cheek: 0.96, chin: 0.86, height: 0.92 },
  koala: { cheek: 0.96, chin: 0.84, height: 0.92 },
  tiger: { cheek: 1.02, chin: 0.84, height: 0.92 },
  penguin: { cheek: 0.88, chin: 0.84, height: 0.92 },
  pig: { cheek: 1, chin: 0.86, height: 0.88 },
};

function polygon(c, points, color) {
  c.fillStyle = color;
  c.beginPath();
  for (const [x, y] of points) c.lineTo(x, y);
  c.closePath();
  c.fill();
}

function drawEars(c, key, look) {
  for (const s of [-1, 1]) {
    const fur = s > 0 ? look.shade : look.fur;
    if (key === "cat" || key === "fox" || key === "raccoon") {
      const tall = key === "fox" ? 1.62 : key === "cat" ? 1.42 : 1.2;
      polygon(c, [[s * 0.22, -0.74], [s * 0.72, -tall], [s * 0.96, -0.2]], fur);
      polygon(c, [[s * 0.42, -0.78], [s * 0.7, -tall + 0.26], [s * 0.82, -0.5]], key === "fox" ? COLORS.ink : look.dark || look.light);
    } else if (key === "bear" || key === "tiger") {
      fillCircle(c, s * 0.74, -0.72, 0.31, fur);
      fillCircle(c, s * 0.74, -0.7, 0.17, look.light);
    } else if (key === "panda") {
      fillCircle(c, s * 0.8, -0.72, 0.34, look.dark);
    } else if (key === "koala") {
      fillEllipse(c, s * 1.04, -0.42, 0.46, 0.5, 0, fur);
      fillEllipse(c, s * 1.06, -0.38, 0.27, 0.31, 0, look.light);
    } else if (key === "rabbit") {
      fillEllipse(c, s * 0.36, -1.34, 0.21, 0.72, s * 0.12, fur);
      fillEllipse(c, s * 0.36, -1.28, 0.1, 0.52, s * 0.12, "#dba79c");
    } else if (key === "pig") {
      polygon(c, [[s * 0.3, -0.76], [s * 0.98, -1.14], [s * 0.92, -0.3]], look.shade);
    } else if (key === "owl") {
      polygon(c, [[s * 0.12, -0.8], [s * 0.92, -1.28], [s * 0.9, -0.2]], fur);
    } else if (key === "frog") {
      fillCircle(c, s * 0.56, -0.7, 0.4, fur);
    }
  }
}

// Everything on the fur that is under the eyes.
function drawMarkings(c, key, look) {
  if (key === "fox") {
    for (const s of [-1, 1]) {
      c.fillStyle = look.light;
      c.beginPath();
      c.moveTo(s * 1.06, 0.06);
      c.quadraticCurveTo(s * 0.42, 0.12, 0, 0.6);
      c.lineTo(0, 1.1);
      c.lineTo(s * 1.1, 1.1);
      c.fill();
    }
  } else if (key === "raccoon") {
    fillEllipse(c, 0, 0.62, 0.62, 0.46, 0, look.light);
    for (const s of [-1, 1]) {
      fillEllipse(c, s * 0.5, -0.3, 0.5, 0.16, s * 0.3, look.light);
      fillEllipse(c, s * 0.56, 0.04, 0.54, 0.27, s * 0.32, look.dark);
    }
  } else if (key === "panda") {
    for (const s of [-1, 1]) fillEllipse(c, s * 0.42, 0.04, 0.27, 0.34, s * 0.55, look.dark);
  } else if (key === "penguin") {
    for (const s of [-1, 1]) fillEllipse(c, s * 0.36, 0.22, 0.46, 0.62, s * -0.12, look.light);
  } else if (key === "owl") {
    for (const s of [-1, 1]) fillCircle(c, s * 0.42, 0, 0.46, look.light);
  } else if (key === "tiger") {
    fillEllipse(c, 0, 0.6, 0.6, 0.38, 0, look.light);
    for (const s of [-1, 1]) {
      for (const [y, w] of [[0.12, 0.34], [0.36, 0.3], [0.6, 0.26]]) {
        polygon(c, [[s * 1.1, y - 0.08], [s * (1.02 - w), y + 0.02], [s * 1.1, y + 0.07]], look.dark);
      }
    }
    polygon(c, [[-0.1, -1], [0.1, -1], [0, -0.4]], look.dark);
    for (const s of [-1, 1]) polygon(c, [[s * 0.24, -1], [s * 0.42, -1], [s * 0.26, -0.46]], look.dark);
  } else if (key === "cat") {
    fillEllipse(c, 0, 0.6, 0.46, 0.34, 0, look.light);
    polygon(c, [[-0.12, -0.9], [0.12, -0.9], [0.02, 0.3], [-0.02, 0.3]], look.light);
  } else if (key === "bear") {
    fillEllipse(c, 0, 0.5, 0.46, 0.38, 0, look.light);
  } else if (key === "rabbit") {
    fillEllipse(c, 0, 0.56, 0.42, 0.32, 0, look.light);
  } else if (key === "frog") {
    fillEllipse(c, 0, 0.72, 0.9, 0.38, 0, look.light);
  }
}

// open: how open the eyes are, tilt: slope of the brows (negative = worried),
// iris: size of the pupils.
const EXPRESSIONS = {
  focus: { open: 0.62, tilt: 0.3, iris: 1, mouth: "flat" },
  intense: { open: 0.46, tilt: 0.46, iris: 0.8, mouth: "tight" },
  shock: { open: 1.15, tilt: -0.12, iris: 0.5, mouth: "open" },
  sad: { open: 0.5, tilt: -0.34, iris: 1, mouth: "down" },
  relief: { open: 0, tilt: -0.1, iris: 1, mouth: "flat" },
  proud: { open: 0.42, tilt: 0.2, iris: 1, mouth: "smirk" },
  sleep: { open: 0, tilt: 0, iris: 1, mouth: "flat" },
};

function eyePlace(key) {
  if (key === "frog") return { x: 0.56, y: -0.68, r: 0.3 };
  if (key === "owl") return { x: 0.42, y: 0, r: 0.33 };
  if (key === "raccoon") return { x: 0.46, y: 0.02, r: 0.2 };
  return { x: 0.42, y: 0, r: 0.23 };
}

function drawEyes(c, key, look, pose) {
  const face = EXPRESSIONS[pose.mood] || EXPRESSIONS.focus;
  const { x: eyeX, y: eyeY, r } = eyePlace(key);
  const open = pose.blink ? 0 : face.open;
  const onDark = key === "panda" || key === "raccoon";
  const line = onDark ? look.light : key === "penguin" ? look.fur : COLORS.ink;
  c.lineCap = "round";
  for (const s of [-1, 1]) {
    c.save();
    c.translate(s * eyeX, eyeY);
    if (open <= 0) {
      c.strokeStyle = line;
      c.lineWidth = 0.075;
      c.beginPath();
      c.moveTo(-r * 0.8, 0.02);
      c.quadraticCurveTo(0, 0.12, r * 0.8, 0.02);
      c.stroke();
    } else {
      // The upper lid cuts the eye along the slope of the brow.
      const lid = r - 2 * r * Math.min(1, open);
      c.save();
      c.beginPath();
      c.moveTo(-r * 1.5, lid + s * r * 1.5 * face.tilt);
      c.lineTo(r * 1.5, lid - s * r * 1.5 * face.tilt);
      c.lineTo(r * 1.5, r * 1.5);
      c.lineTo(-r * 1.5, r * 1.5);
      c.closePath();
      c.clip();
      fillEllipse(c, 0, 0, r * 1.02, r, 0, key === "owl" ? COLORS.accent : "#ffffff");
      const gx = pose.gazeX * r * 0.42;
      const gy = pose.gazeY * r * 0.42 + r * 0.12;
      fillCircle(c, gx, gy, r * 0.52 * face.iris, COLORS.ink);
      fillCircle(c, gx + r * 0.16, gy - r * 0.12, r * 0.13 * face.iris, "#ffffff");
      c.restore();
    }
    // Brow
    const browY = open <= 0 ? -r * 1.1 : r - 2 * r * Math.min(1.25, open) - r * 0.22;
    c.strokeStyle = line;
    c.lineWidth = key === "owl" ? 0.15 : 0.115;
    c.beginPath();
    c.moveTo(-r * 1.12, browY + s * r * 1.12 * face.tilt);
    c.lineTo(r * 1.12, browY - s * r * 1.12 * face.tilt);
    c.stroke();
    c.restore();
  }
}

function drawMouth(c, key, look, mood) {
  const { mouth } = EXPRESSIONS[mood] || EXPRESSIONS.focus;
  if (key === "owl" || key === "penguin") {
    const beak = look.beak || "#d9a441";
    const open = mouth === "open" ? 0.16 : 0;
    polygon(c, [[-0.17, 0.24], [0.17, 0.24], [0, 0.62 - open]], beak);
    if (open) polygon(c, [[-0.12, 0.5], [0.12, 0.5], [0, 0.78]], beak);
    return;
  }
  let y = 0.62;
  if (key === "pig") {
    fillEllipse(c, 0, 0.36, 0.32, 0.22, 0, look.light);
    for (const s of [-1, 1]) fillEllipse(c, s * 0.11, 0.36, 0.05, 0.08, 0, "#8d4a42");
    y = 0.7;
  } else if (key === "koala") {
    fillEllipse(c, 0, 0.26, 0.19, 0.31, 0, COLORS.ink);
    y = 0.7;
  } else if (key === "frog") {
    y = 0.42;
  } else {
    const noseY = key === "fox" ? 0.66 : key === "raccoon" ? 0.44 : 0.32;
    const w = key === "bear" || key === "panda" ? 0.17 : key === "fox" ? 0.15 : 0.12;
    c.fillStyle = key === "cat" || key === "rabbit" || key === "tiger" ? "#a9554c" : COLORS.ink;
    c.beginPath();
    c.moveTo(-w, noseY - 0.05);
    c.quadraticCurveTo(0, noseY - 0.13, w, noseY - 0.05);
    c.quadraticCurveTo(w * 0.6, noseY + 0.12, 0, noseY + 0.13);
    c.quadraticCurveTo(-w * 0.6, noseY + 0.12, -w, noseY - 0.05);
    c.fill();
    y = noseY + 0.27;
  }
  const w = key === "frog" ? 0.6 : key === "fox" ? 0.13 : 0.2;
  c.strokeStyle = c.fillStyle = COLORS.ink;
  c.lineWidth = 0.065;
  c.lineCap = "round";
  c.beginPath();
  if (mouth === "open") {
    c.ellipse(0, y + 0.02, w * 0.55, 0.12, 0, 0, Math.PI * 2);
    c.fill();
    return;
  }
  const bend = { flat: 0, tight: -0.03, down: -0.12, smirk: 0.05 }[mouth];
  c.moveTo(-w, y);
  c.quadraticCurveTo(0, y + bend * 2, w, mouth === "smirk" ? y - 0.1 : y);
  c.stroke();
}

// What a serious competitor wears.
function drawGear(c, key, look) {
  const { gear, gearColor: color } = look;
  if (gear === "band") {
    c.save();
    headPath(c, HEADS[key]);
    c.clip();
    c.strokeStyle = color;
    c.lineWidth = 0.2;
    c.beginPath();
    c.moveTo(-1.2, -0.36);
    c.quadraticCurveTo(0, -0.66, 1.2, -0.36);
    c.stroke();
    c.restore();
  } else if (gear === "headset") {
    c.strokeStyle = color;
    c.lineWidth = 0.15;
    c.beginPath();
    c.ellipse(0, -0.02, 1.08, 1.0, 0, Math.PI * 1.04, Math.PI * 1.96);
    c.stroke();
    for (const s of [-1, 1]) {
      roundedRect(c, s * 1.06 - 0.17, -0.28, 0.34, 0.62, 0.14);
      c.fillStyle = color;
      c.fill();
    }
    c.lineWidth = 0.07;
    c.beginPath();
    c.moveTo(-1.06, 0.3);
    c.quadraticCurveTo(-1, 0.86, -0.42, 0.84);
    c.stroke();
    fillEllipse(c, -0.4, 0.84, 0.13, 0.08, 0, color);
  } else if (gear === "visor") {
    const y = key === "frog" ? -0.98 : -0.44;
    c.fillStyle = color;
    c.beginPath();
    c.moveTo(-0.92, y);
    c.quadraticCurveTo(0, y - 0.34, 0.92, y);
    c.quadraticCurveTo(0.98, y + 0.16, 1.08, y + 0.22);
    c.quadraticCurveTo(0, y - 0.06, -1.08, y + 0.22);
    c.quadraticCurveTo(-0.98, y + 0.16, -0.92, y);
    c.fill();
  }
}

const CALM = { mood: "focus", blink: false, gazeX: 0, gazeY: 0, sweat: 0 };

function drawHead(c, key, pose = CALM) {
  const look = animalLook(key);
  drawEars(c, key, look);
  headPath(c, HEADS[key]);
  c.fillStyle = look.fur;
  c.fill();
  c.save();
  c.clip();
  // Light comes from the left: the other half is in shade.
  c.fillStyle = look.shade;
  c.fillRect(0, -1.2, 1.4, 2.6);
  drawMarkings(c, key, look);
  c.restore();
  if (look.gear !== "visor") drawGear(c, key, look);
  drawEyes(c, key, look, pose);
  drawMouth(c, key, look, pose.mood);
  if (look.gear === "visor") drawGear(c, key, look);
  if (pose.sweat > 0) {
    c.globalAlpha *= Math.min(1, pose.sweat * 2);
    const y = -0.3 + pose.sweat * 0.7;
    c.fillStyle = "#bfeaff";
    c.beginPath();
    c.moveTo(0.8, y - 0.24);
    c.quadraticCurveTo(0.98, y + 0.04, 0.8, y + 0.1);
    c.quadraticCurveTo(0.62, y + 0.04, 0.8, y - 0.24);
    c.fill();
  }
}

// Shoulders and chest, in the units of the head, whose center is at 0, 0.
function drawBody(c, key) {
  const look = animalLook(key);
  c.fillStyle = look.sweater;
  c.beginPath();
  c.moveTo(-0.5, 0.72);
  c.bezierCurveTo(-1.2, 0.98, -1.5, 1.2, -1.56, 2);
  c.lineTo(-1.5, 4.6);
  c.lineTo(1.5, 4.6);
  c.lineTo(1.56, 2);
  c.bezierCurveTo(1.5, 1.2, 1.2, 0.98, 0.5, 0.72);
  c.closePath();
  c.fill();
  c.save();
  c.clip();
  c.fillStyle = "rgba(0, 0, 0, 0.13)";
  c.fillRect(0, 0, 2, 5);
  c.restore();
  roundedRect(c, -0.6, 0.66, 1.2, 0.42, 0.16);
  c.fillStyle = look.sweater;
  c.fill();
  c.fillStyle = "rgba(0, 0, 0, 0.2)";
  c.fill();
}

// An arm lying on the table, from the shoulder to the hand. "width" is its
// thickness at the hand; it is thicker or thinner at the other end according
// to the perspective.
function drawArm(c, key, from, to, bend, fromWidth, width) {
  const look = animalLook(key);
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const length = Math.hypot(dx, dy) || 1;
  const nx = -dy / length;
  const ny = dx / length;
  const elbow = { x: from.x + dx * 0.5 + nx * bend, y: from.y + dy * 0.5 + ny * bend };
  const at = (t) => {
    const a = (1 - t) ** 2;
    const b = 2 * t * (1 - t);
    return { x: a * from.x + b * elbow.x + t * t * to.x, y: a * from.y + b * elbow.y + t * t * to.y };
  };
  const strip = (t0, t1, extra, color) => {
    const left = [];
    const right = [];
    for (let i = 0; i <= 14; i++) {
      const t = t0 + ((t1 - t0) * i) / 14;
      const p = at(t);
      const q = at(t + 0.01);
      const l = Math.hypot(q.x - p.x, q.y - p.y) || 1;
      const half = ((fromWidth + (width - fromWidth) * t) * extra) / 2;
      left.push([p.x - ((q.y - p.y) / l) * half, p.y + ((q.x - p.x) / l) * half]);
      right.unshift([p.x + ((q.y - p.y) / l) * half, p.y - ((q.x - p.x) / l) * half]);
    }
    polygon(c, [...left, ...right], color);
  };
  const fur = look.dark && key !== "tiger" ? look.dark : look.fur;
  strip(0.5, 1, 0.78, fur);
  strip(0, 0.72, 1.08, look.sweater);
  strip(0.68, 0.75, 1.2, look.sweater);
  strip(0.68, 0.75, 1.2, "rgba(0, 0, 0, 0.2)");

  // Hand: a palm and three fingers pressing on the edge of the card.
  const end = at(1);
  const before = at(0.94);
  c.save();
  c.translate(end.x, end.y);
  c.rotate(Math.atan2(end.y - before.y, end.x - before.x) + Math.PI / 2);
  for (const i of [-1, 0, 1]) {
    c.save();
    c.rotate(i * 0.3);
    roundedRect(c, -width * 0.17 + i * width * 0.12, -width * 0.86 + Math.abs(i) * width * 0.1, width * 0.34, width * 0.8, width * 0.17);
    c.fillStyle = fur;
    c.fill();
    c.strokeStyle = "rgba(0, 0, 0, 0.28)";
    c.lineWidth = Math.max(1, width * 0.05);
    c.stroke();
    c.restore();
  }
  fillEllipse(c, 0, 0, width * 0.52, width * 0.46, 0, fur);
  c.restore();
}

const portraits = new Map();

// Head and shoulders, as an image for the HTML parts of the page.
function portraitUrl(key, mood = "focus") {
  const id = `${key}-${mood}`;
  if (!portraits.has(id)) {
    const img = document.createElement("canvas");
    img.width = img.height = 200;
    const c = img.getContext("2d");
    const tall = key === "rabbit";
    c.translate(100, tall ? 118 : 104);
    c.scale(tall ? 50 : 58, tall ? 50 : 58);
    drawBody(c, key);
    drawHead(c, key, { ...CALM, mood });
    portraits.set(id, img.toDataURL());
  }
  return portraits.get(id);
}

function logoUrl(color, background) {
  const img = document.createElement("canvas");
  img.width = img.height = 320;
  const c = img.getContext("2d");
  c.translate(160, 160);
  c.scale(158, 158);
  drawLogo(c, color, background);
  return img.toDataURL();
}
