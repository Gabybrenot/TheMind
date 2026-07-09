"use strict";

const WIDTH = 1200;
const HEIGHT = 900;
const CARD_W = 70;
const CARD_H = 100;
const HAND_Y = HEIGHT - 100;
const TABLE_CENTER = { x: WIDTH / 2, y: 320 };
const TABLE_RX = 210;
const TABLE_RY = 135;
const SEAT_RX = 440;
const SEAT_RY = 230;
const SNAP_SPEED = 12;
const PUSH_SEND_EPSILON = 0.003;

const canvas = document.getElementById("game");
const ctx = canvas.getContext("2d");

const overlayJoin = document.getElementById("overlay-join");
const overlayLobby = document.getElementById("overlay-lobby");
const overlayGameOver = document.getElementById("overlay-gameover");
const gameScreen = document.getElementById("game-screen");

const joinForm = document.getElementById("join-form");
const nameInput = document.getElementById("name-input");
const joinError = document.getElementById("join-error");

const playerList = document.getElementById("player-list");
const settingLives = document.getElementById("setting-lives");
const settingLevel = document.getElementById("setting-level");
const startButton = document.getElementById("start-button");

const gameoverTitle = document.getElementById("gameover-title");
const gameoverSub = document.getElementById("gameover-sub");
const replayButton = document.getElementById("replay-button");

const hudLevel = document.getElementById("hud-level");
const hudLives = document.getElementById("hud-lives");
const sortToggle = document.getElementById("sort-toggle");
const bannerEl = document.getElementById("banner");

const chatPanel = document.getElementById("chat-panel");
const chatToggle = document.getElementById("chat-toggle");
const chatMessages = document.getElementById("chat-messages");
const chatForm = document.getElementById("chat-form");
const chatInput = document.getElementById("chat-input");

const defeatPanel = document.getElementById("defeat-panel");
const defeatTiming = document.getElementById("defeat-timing");
const voteSection = document.getElementById("vote-section");
const voteButtons = document.getElementById("vote-buttons");
const voteStatus = document.getElementById("vote-status");
const voteResultBox = document.getElementById("vote-result-box");

const state = {
  phase: "join", // join | lobby | playing | game_over
  myId: null,
  players: [],
  level: 1,
  lives: 0,
  pile: [],
  hand: [],
  settings: { starting_lives: 3, starting_level: 1 },
  banner: "",
  bannerTimer: 0,
  sortDescending: false,
  gameOverWon: false,
  gameOverLevel: 0,
  locked: false,
  countdownValue: 0,
  defeatReveal: null,
  awaitingVotes: false,
  votesCast: 0,
  myVote: null,
};

let inlineCountdownTimer = null;

function startInlineCountdown(seconds) {
  state.countdownValue = seconds;
  clearInterval(inlineCountdownTimer);
  inlineCountdownTimer = setInterval(() => {
    state.countdownValue -= 1;
    if (state.countdownValue <= 0) clearInterval(inlineCountdownTimer);
  }, 1000);
}

let draggingCard = null;
let lastSentProgress = null;
let pendingProgress = null;
let lastSentLateral = null;
let pendingLateral = null;
const PUSH_SEND_EPSILON_LATERAL = 1.5; // pixels

// Decompose un point en (progress, lateral) le long de l'axe origin -> target :
// progress = 0..1 sur cet axe, lateral = ecart perpendiculaire en pixels.
// Sert a la fois a encoder son propre geste et a le reconstruire pour un
// siege distant, quelle que soit sa position autour de la table.
function decomposeMovement(origin, target, point) {
  const fx = target.x - origin.x;
  const fy = target.y - origin.y;
  const dist = Math.hypot(fx, fy) || 1;
  const fux = fx / dist;
  const fuy = fy / dist;
  const pux = fuy;
  const puy = -fux;
  const rx = point.x - origin.x;
  const ry = point.y - origin.y;
  const forward = rx * fux + ry * fuy;
  const lateral = rx * pux + ry * puy;
  return { progress: Math.max(0, Math.min(1, forward / dist)), lateral };
}

function composePosition(origin, target, progress, lateral) {
  const fx = target.x - origin.x;
  const fy = target.y - origin.y;
  const dist = Math.hypot(fx, fy) || 1;
  const fux = fx / dist;
  const fuy = fy / dist;
  const pux = fuy;
  const puy = -fux;
  return {
    x: origin.x + fux * progress * dist + pux * lateral,
    y: origin.y + fuy * progress * dist + puy * lateral,
  };
}

// --------------------------------------------------------------------
// Reseau
// --------------------------------------------------------------------

let ws = null;

function send(msg) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(msg));
  }
}

async function connect() {
  // Derriere un tunnel ngrok gratuit, le handshake WebSocket est intercepte
  // par la page d'avertissement ("interstitiel") s'il n'a pas deja ete
  // contourne. Cette requete prealable declenche le contournement (cookie)
  // avant d'ouvrir le WebSocket. Sans rapport avec ngrok, elle est sans effet.
  try {
    await fetch(location.origin + "/", { headers: { "ngrok-skip-browser-warning": "true" } });
  } catch (err) {
    // ignore : pas bloquant, on tente quand meme la connexion WebSocket
  }

  const protocol = location.protocol === "https:" ? "wss" : "ws";
  ws = new WebSocket(`${protocol}://${location.host}/ws`);

  ws.addEventListener("open", () => {
    const btn = joinForm.querySelector("button");
    btn.disabled = false;
    btn.textContent = "Rejoindre";
  });

  ws.addEventListener("close", () => {
    if (state.phase !== "game_over" && !joinError.textContent) {
      joinError.textContent = "Connexion au serveur perdue.";
    }
  });

  ws.addEventListener("message", (event) => {
    handleMessage(JSON.parse(event.data));
  });
}

connect();

joinForm.addEventListener("submit", (evt) => {
  evt.preventDefault();
  const name = nameInput.value.trim() || "Joueur";
  send({ type: "join", name });
  joinForm.querySelector("button").disabled = true;
});

function handleMessage(msg) {
  switch (msg.type) {
    case "welcome":
      state.myId = msg.id;
      setPhase("lobby");
      break;

    case "join_refused":
      joinError.textContent = msg.reason;
      joinForm.querySelector("button").disabled = false;
      break;

    case "state":
      state.players = msg.players;
      state.level = msg.level;
      state.lives = msg.lives;
      state.pile = msg.pile;
      state.settings = msg.settings;
      state.awaitingVotes = msg.awaiting_votes;
      state.votesCast = msg.votes_cast;
      if (state.phase === "lobby") {
        updateLobby();
      }
      if (state.awaitingVotes) {
        voteStatus.textContent = `${state.votesCast} / ${state.players.length} ont vote`;
      }
      break;

    case "level_countdown":
      state.level = msg.level;
      state.lives = msg.lives;
      state.pile = [];
      draggingCard = null;
      state.locked = true;
      state.defeatReveal = null;
      state.myVote = null;
      defeatPanel.classList.add("hidden");
      setPhase("playing");
      showBanner(`Niveau ${state.level}`, 2.0);
      startInlineCountdown(msg.seconds);
      break;

    case "level_go":
      state.locked = false;
      break;

    case "hand":
      reconcileHand(msg.hand);
      break;

    case "play_result":
      if (msg.mistake) {
        const extra = msg.revealed.length ? `, cartes revelees : ${msg.revealed.join(", ")}` : "";
        showBanner(`Erreur ! Carte ${msg.value} jouee trop tot${extra}`, 3.0);
      } else {
        showBanner(`Carte ${msg.value} jouee !`, 1.5);
      }
      break;

    case "defeat_reveal":
      state.defeatReveal = { value: msg.value, seconds: msg.seconds_since_previous, hands: msg.hands };
      showDefeatPanel();
      break;

    case "vote_result":
      showVoteResult(msg);
      break;

    case "game_over":
      state.gameOverWon = msg.won;
      state.gameOverLevel = msg.level;
      setPhase("game_over");
      break;

    case "chat":
      appendChatMessage(msg.name, msg.text, msg.id === state.myId);
      break;
  }
}

function appendChatMessage(name, text, mine) {
  const div = document.createElement("div");
  div.className = "chat-msg" + (mine ? " mine" : "");
  const nameSpan = document.createElement("span");
  nameSpan.className = "chat-name";
  nameSpan.textContent = name + " : ";
  div.appendChild(nameSpan);
  div.appendChild(document.createTextNode(text));
  chatMessages.appendChild(div);
  chatMessages.scrollTop = chatMessages.scrollHeight;
}

chatForm.addEventListener("submit", (evt) => {
  evt.preventDefault();
  const text = chatInput.value.trim();
  if (!text) return;
  send({ type: "chat", text });
  chatInput.value = "";
});

chatToggle.addEventListener("click", () => {
  chatPanel.classList.toggle("expanded");
});

// --------------------------------------------------------------------
// Revelation de defaite + vote du fautif
// --------------------------------------------------------------------

function showDefeatPanel() {
  const reveal = state.defeatReveal;
  defeatTiming.textContent =
    reveal.seconds !== null
      ? `${reveal.seconds.toFixed(1)} s se sont ecoulees entre l'avant-derniere carte et la carte fatale (${reveal.value}).`
      : `Carte fatale : ${reveal.value}.`;

  voteButtons.innerHTML = "";
  for (const p of state.players) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = p.name;
    btn.addEventListener("click", () => {
      state.myVote = p.id;
      send({ type: "vote", target_id: p.id });
      [...voteButtons.children].forEach((b) => b.classList.remove("selected"));
      btn.classList.add("selected");
    });
    voteButtons.appendChild(btn);
  }
  voteStatus.textContent = `${state.votesCast} / ${state.players.length} ont vote`;
  voteSection.classList.remove("hidden");
  voteResultBox.classList.add("hidden");
  defeatPanel.classList.remove("hidden");
}

function showVoteResult(msg) {
  voteSection.classList.add("hidden");
  const lines = Object.entries(msg.tally)
    .sort((a, b) => b[1] - a[1])
    .map(([name, count]) => `${name} : ${count} voix`);
  const blamedText = msg.blamed.length ? msg.blamed.join(" et ") : "personne (egalite generale)";
  voteResultBox.innerHTML = "";
  const title = document.createElement("p");
  title.innerHTML = `<strong>Blame collectif : ${blamedText}</strong> 🙈`;
  voteResultBox.appendChild(title);
  for (const line of lines) {
    const p = document.createElement("p");
    p.textContent = line;
    voteResultBox.appendChild(p);
  }
  voteResultBox.classList.remove("hidden");
}

// --------------------------------------------------------------------
// Phases / ecrans
// --------------------------------------------------------------------

function setPhase(phase) {
  state.phase = phase;
  overlayJoin.classList.toggle("hidden", phase !== "join");
  overlayLobby.classList.toggle("hidden", phase !== "lobby");
  overlayGameOver.classList.toggle("hidden", phase !== "game_over");
  gameScreen.classList.toggle("hidden", phase !== "playing");

  document.body.classList.toggle("with-chat", phase !== "join");
  chatPanel.classList.toggle("hidden", phase === "join");

  if (phase !== "playing") {
    defeatPanel.classList.add("hidden");
  }
  if (phase === "lobby") {
    updateLobby();
    state.defeatReveal = null;
    state.myVote = null;
  }
  if (phase === "game_over") {
    gameoverTitle.textContent = state.gameOverWon ? "GAGNE !" : "PERDU...";
    gameoverSub.textContent = state.gameOverWon
      ? `Tous les niveaux termines (niveau ${state.gameOverLevel})`
      : `Plus de vies - niveau atteint : ${state.gameOverLevel}`;
  }
}

function updateLobby() {
  playerList.innerHTML = "";
  for (const p of state.players) {
    const li = document.createElement("li");
    const shameTag = p.shame > 0 ? ` \u{1F648}${p.shame}` : "";
    li.textContent = p.name + (p.id === state.myId ? " (toi)" : "") + shameTag;
    playerList.appendChild(li);
  }
  if (document.activeElement !== settingLives) settingLives.value = state.settings.starting_lives;
  if (document.activeElement !== settingLevel) settingLevel.value = state.settings.starting_level;

  const enoughPlayers = state.players.length >= 2;
  startButton.disabled = !enoughPlayers;
  startButton.textContent = enoughPlayers
    ? `Demarrer la partie (${state.players.length} joueurs)`
    : "En attente d'un 2e joueur...";
}

settingLives.addEventListener("change", sendConfig);
settingLevel.addEventListener("change", sendConfig);

function sendConfig() {
  send({
    type: "config",
    starting_lives: parseInt(settingLives.value, 10),
    starting_level: parseInt(settingLevel.value, 10),
  });
}

startButton.addEventListener("click", () => send({ type: "start" }));

replayButton.addEventListener("click", () => setPhase("lobby"));

sortToggle.addEventListener("click", () => {
  state.sortDescending = !state.sortDescending;
  sortToggle.textContent = state.sortDescending ? "Trier : decroissant" : "Trier : croissant";
  layoutHand(draggingCard);
});

function showBanner(text, seconds) {
  state.banner = text;
  state.bannerTimer = seconds;
}

// --------------------------------------------------------------------
// Main du joueur
// --------------------------------------------------------------------

function handSlotX(index, count) {
  const totalWidth = (count - 1) * (CARD_W + 15);
  const startX = WIDTH / 2 - totalWidth / 2;
  return startX + index * (CARD_W + 15);
}

function sortedHand() {
  const copy = [...state.hand];
  copy.sort((a, b) => (state.sortDescending ? b.value - a.value : a.value - b.value));
  return copy;
}

function layoutHand(exclude) {
  const others = sortedHand().filter((c) => c !== exclude);
  others.forEach((c, i) => {
    c.tx = handSlotX(i, others.length);
    c.ty = HAND_Y;
  });
}

function reconcileHand(values) {
  const existing = new Map(state.hand.map((c) => [c.value, c]));
  const newHand = [];
  for (const v of values) {
    let c = existing.get(v);
    let isNew = false;
    if (!c) {
      c = { value: v, x: 0, y: 0, tx: 0, ty: 0 };
      isNew = true;
    }
    c._isNew = isNew;
    newHand.push(c);
  }
  state.hand = newHand;
  layoutHand(null);
  for (const c of state.hand) {
    if (c._isNew) {
      c.x = c.tx;
      c.y = c.ty;
      delete c._isNew;
    }
  }
}

function isOverTable(card) {
  const dx = (card.x - TABLE_CENTER.x) / TABLE_RX;
  const dy = (card.y - TABLE_CENTER.y) / TABLE_RY;
  return dx * dx + dy * dy <= 1.0;
}

function cardAt(pos) {
  for (let i = state.hand.length - 1; i >= 0; i--) {
    const c = state.hand[i];
    if (
      pos.x >= c.x - CARD_W / 2 &&
      pos.x <= c.x + CARD_W / 2 &&
      pos.y >= c.y - CARD_H / 2 &&
      pos.y <= c.y + CARD_H / 2
    ) {
      return c;
    }
  }
  return null;
}

// --------------------------------------------------------------------
// Entrees souris / tactile
// --------------------------------------------------------------------

function getCanvasPos(evt) {
  const rect = canvas.getBoundingClientRect();
  const scaleX = canvas.width / rect.width;
  const scaleY = canvas.height / rect.height;
  return {
    x: (evt.clientX - rect.left) * scaleX,
    y: (evt.clientY - rect.top) * scaleY,
  };
}

canvas.addEventListener("pointerdown", (evt) => {
  if (state.phase !== "playing" || state.locked) return;
  const pos = getCanvasPos(evt);
  const c = cardAt(pos);
  if (c) {
    draggingCard = c;
    lastSentProgress = null;
    lastSentLateral = null;
    pendingProgress = null;
    pendingLateral = null;
    canvas.setPointerCapture(evt.pointerId);
    layoutHand(draggingCard);
  }
});

canvas.addEventListener("pointermove", (evt) => {
  if (!draggingCard) return;
  const pos = getCanvasPos(evt);
  draggingCard.x = pos.x;
  draggingCard.y = pos.y;

  const handAnchor = { x: handSlotX(0, 1), y: HAND_Y };
  const { progress, lateral } = decomposeMovement(handAnchor, TABLE_CENTER, draggingCard);
  pendingProgress = progress;
  pendingLateral = lateral;
});

function endDrag(evt) {
  if (!draggingCard) return;
  if (isOverTable(draggingCard)) {
    send({ type: "play", value: draggingCard.value });
  } else {
    send({ type: "release" });
    layoutHand(null);
  }
  draggingCard = null;
  pendingProgress = null;
  pendingLateral = null;
}

canvas.addEventListener("pointerup", endDrag);
canvas.addEventListener("pointercancel", endDrag);

// --------------------------------------------------------------------
// Rendu
// --------------------------------------------------------------------

function makeCardSurface(value, fill) {
  const off = document.createElement("canvas");
  off.width = CARD_W;
  off.height = CARD_H;
  const c = off.getContext("2d");
  drawRoundedRect(c, 0, 0, CARD_W, CARD_H, 10, fill, "#0a0a0a");
  c.fillStyle = "#0f0f0f";
  c.font = "bold 34px system-ui, sans-serif";
  c.textAlign = "center";
  c.textBaseline = "middle";
  c.fillText(String(value), CARD_W / 2, CARD_H / 2 + 2);
  return off;
}

function makeCardBack() {
  const off = document.createElement("canvas");
  off.width = CARD_W;
  off.height = CARD_H;
  const c = off.getContext("2d");
  drawRoundedRect(c, 0, 0, CARD_W, CARD_H, 10, "#781422", "#0a0a0a");
  drawRoundedRect(c, 7, 7, CARD_W - 14, CARD_H - 14, 8, null, "#a02d37", 3);
  return off;
}

function drawRoundedRect(c, x, y, w, h, r, fill, stroke, lineWidth) {
  c.beginPath();
  c.moveTo(x + r, y);
  c.arcTo(x + w, y, x + w, y + h, r);
  c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r);
  c.arcTo(x, y, x + w, y, r);
  c.closePath();
  if (fill) {
    c.fillStyle = fill;
    c.fill();
  }
  if (stroke) {
    c.strokeStyle = stroke;
    c.lineWidth = lineWidth || 2;
    c.stroke();
  }
}

const cardBackImg = makeCardBack();
const cardImgCache = new Map();

function cardImage(value) {
  if (!cardImgCache.has(value)) {
    cardImgCache.set(value, makeCardSurface(value, "#ebebeb"));
  }
  return cardImgCache.get(value);
}

function blitRotated(img, x, y, angleDeg) {
  ctx.save();
  ctx.translate(x, y);
  if (angleDeg) ctx.rotate((angleDeg * Math.PI) / 180);
  ctx.drawImage(img, -CARD_W / 2, -CARD_H / 2);
  ctx.restore();
}

function pileJitter(index) {
  const rand = (n) => {
    const x = Math.sin(n) * 10000;
    return x - Math.floor(x);
  };
  const seed = index * 97 + 13;
  return {
    dx: (rand(seed) - 0.5) * 28,
    dy: (rand(seed + 1) - 0.5) * 20 - index * 1.5,
    angle: (rand(seed + 2) - 0.5) * 24,
  };
}

function seatPositions(n) {
  if (n <= 0) return [];
  const startDeg = 200;
  const endDeg = 340;
  const pts = [];
  for (let i = 0; i < n; i++) {
    const t = n === 1 ? 0.5 : i / (n - 1);
    const deg = startDeg + t * (endDeg - startDeg);
    const rad = (deg * Math.PI) / 180;
    pts.push({
      x: TABLE_CENTER.x + Math.cos(rad) * SEAT_RX,
      y: TABLE_CENTER.y + Math.sin(rad) * SEAT_RY,
    });
  }
  return pts;
}

function drawTable(highlight) {
  ctx.fillStyle = highlight ? "#2e6e46" : "#245a3a";
  ctx.strokeStyle = "#143c26";
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.ellipse(TABLE_CENTER.x, TABLE_CENTER.y, TABLE_RX, TABLE_RY, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
}

// Materialise les cartes d'un joueur en petit eventail (pas une simple pile
// abstraite) : dos de carte tant qu'elles sont cachees, faces visibles une
// fois revelees en fin de partie perdue.
function drawHandFan(centerX, y, count, faceUp, values, highlightDiff) {
  if (count <= 0) return;
  const spacing = Math.min(22, 150 / count);
  const startX = centerX - ((count - 1) * spacing) / 2;
  for (let i = 0; i < count; i++) {
    const x = startX + i * spacing;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(0.42, 0.42);
    if (faceUp) {
      const v = values[i];
      ctx.drawImage(cardImage(v), -CARD_W / 2, -CARD_H / 2);
      if (highlightDiff !== null && Math.abs(v - highlightDiff.value) === highlightDiff.min) {
        ctx.lineWidth = 7;
        ctx.strokeStyle = "#ffd24a";
        ctx.strokeRect(-CARD_W / 2 - 4, -CARD_H / 2 - 4, CARD_W + 8, CARD_H + 8);
      }
    } else {
      ctx.drawImage(cardBackImg, -CARD_W / 2, -CARD_H / 2);
    }
    ctx.restore();
  }
}

function closestRevealDiff() {
  if (!state.defeatReveal) return null;
  let min = Infinity;
  for (const h of state.defeatReveal.hands) {
    for (const v of h.hand) {
      min = Math.min(min, Math.abs(v - state.defeatReveal.value));
    }
  }
  return Number.isFinite(min) ? { value: state.defeatReveal.value, min } : null;
}

let lastFrameTime = performance.now();

function frame(now) {
  const dt = Math.min(0.05, (now - lastFrameTime) / 1000);
  lastFrameTime = now;

  if (pendingProgress !== null) {
    const progressChanged =
      lastSentProgress === null || Math.abs(pendingProgress - lastSentProgress) > PUSH_SEND_EPSILON;
    const lateralChanged =
      lastSentLateral === null || Math.abs(pendingLateral - lastSentLateral) > PUSH_SEND_EPSILON_LATERAL;
    if (progressChanged || lateralChanged) {
      send({ type: "push", progress: pendingProgress, lateral: pendingLateral });
      lastSentProgress = pendingProgress;
      lastSentLateral = pendingLateral;
    }
  }

  if (state.bannerTimer > 0) {
    state.bannerTimer -= dt;
    bannerEl.textContent = state.banner;
    if (state.bannerTimer <= 0) bannerEl.textContent = "";
  }

  const lerpFactor = Math.min(1, SNAP_SPEED * dt);
  for (const c of state.hand) {
    if (c === draggingCard) continue;
    c.x += (c.tx - c.x) * lerpFactor;
    c.y += (c.ty - c.y) * lerpFactor;
  }

  if (state.phase === "playing") {
    renderPlaying();
    hudLevel.textContent = `Niveau ${state.level}`;
    hudLives.textContent = `Vies : ${state.lives}`;
  }

  requestAnimationFrame(frame);
}

function renderPlaying() {
  ctx.clearRect(0, 0, WIDTH, HEIGHT);

  const overTable = draggingCard && isOverTable(draggingCard);
  drawTable(overTable);

  state.pile.forEach((v, i) => {
    const j = pileJitter(i);
    blitRotated(cardImage(v), TABLE_CENTER.x + j.dx, TABLE_CENTER.y + j.dy, j.angle);
  });

  const revealDiff = closestRevealDiff();
  const others = state.players.filter((p) => p.id !== state.myId);
  const seats = seatPositions(others.length);
  others.forEach((p, i) => {
    const seat = seats[i];
    const shameTag = p.shame > 0 ? `  🙈${p.shame}` : "";
    ctx.fillStyle = "#d2d2dc";
    ctx.font = "16px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(`${p.name} - ${p.cards_left} carte${p.cards_left > 1 ? "s" : ""}${shameTag}`, seat.x, seat.y - 34);

    const revealed = state.defeatReveal && state.defeatReveal.hands.find((h) => h.id === p.id);
    if (revealed) {
      drawHandFan(seat.x, seat.y, revealed.hand.length, true, revealed.hand, revealDiff);
    } else {
      const shown = p.pushing ? p.cards_left - 1 : p.cards_left;
      drawHandFan(seat.x, seat.y, shown, false, null, null);
      if (p.pushing) {
        const ghost = composePosition(seat, TABLE_CENTER, p.progress, p.lateral || 0);
        blitRotated(cardBackImg, ghost.x, ghost.y, 0);
      }
    }
  });

  for (const c of state.hand) {
    if (c !== draggingCard) blitRotated(cardImage(c.value), c.x, c.y, 0);
  }
  if (draggingCard) blitRotated(cardImage(draggingCard.value), draggingCard.x, draggingCard.y, 0);

  if (state.locked) {
    const label = state.countdownValue > 0 ? String(state.countdownValue) : "C'est parti !";
    ctx.font = "bold 90px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.lineWidth = 5;
    ctx.strokeStyle = "#000000";
    ctx.strokeText(label, TABLE_CENTER.x, TABLE_CENTER.y);
    ctx.fillStyle = "#ffffff";
    ctx.fillText(label, TABLE_CENTER.x, TABLE_CENTER.y);
  }
}

requestAnimationFrame(frame);

// Expose l'etat pour le debug (console navigateur : window.__debugState)
window.__debugState = state;
