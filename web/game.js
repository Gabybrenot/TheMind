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
const joinButton = joinForm.querySelector("button");
const joinRoom = document.getElementById("join-room");
const connectionStatus = document.getElementById("connection-status");

const shareLink = document.getElementById("share-link");
const shareButton = document.getElementById("share-button");
const shareQr = document.getElementById("share-qr");
const shareNote = document.getElementById("share-note");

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

// Decompose a point into (progress, lateral) along the origin -> target axis:
// progress = 0..1 along that axis, lateral = perpendicular offset in pixels.
// Used both to encode your own gesture and to reconstruct it for a remote
// seat, whatever its position around the table.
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
// Networking
// --------------------------------------------------------------------

const CLOSE_REPLACED = 4001;
const PING_INTERVAL_MS = 20000;
const PONG_TIMEOUT_MS = 8000;
const BUSY_RETRY_MS = 4000;

let ws = null;
let wantConnection = false; // true from "Join" until refused
let retryCount = 0;
let retryTimer = null;
let pongTimer = null;

function newRoomCode() {
  const letters = "ABCDEFGHJKMNPQRSTUVWXYZ"; // no I, L, O: easy to misread
  const random = crypto.getRandomValues(new Uint8Array(5));
  return [...random].map((n) => letters[n % letters.length]).join("");
}

const roomFromLink = (new URLSearchParams(location.search).get("room") || "")
  .toUpperCase()
  .replace(/[^A-Z0-9]/g, "")
  .slice(0, 12);
const room = roomFromLink || newRoomCode();
const seatKey = `themind-seat-${room}`;

function send(msg) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(msg));
  }
}

function connect() {
  clearTimeout(retryTimer);
  dropConnection();

  const protocol = location.protocol === "https:" ? "wss" : "ws";
  const socket = new WebSocket(`${protocol}://${location.host}/ws`);
  ws = socket;

  socket.addEventListener("open", () => {
    if (ws !== socket) return;
    send({
      type: "join",
      room,
      name: nameInput.value.trim() || "Player",
      // This tab's seat, or else the one another tab of this browser left.
      token: sessionStorage.getItem(seatKey),
      previous: localStorage.getItem(seatKey),
    });
  });

  socket.addEventListener("message", (event) => {
    if (ws !== socket) return;
    clearTimeout(pongTimer);
    handleMessage(JSON.parse(event.data));
  });

  socket.addEventListener("close", (event) => {
    if (ws !== socket) return;
    ws = null;
    if (event.code === CLOSE_REPLACED) {
      wantConnection = false;
      showConnectionLost("You joined from another tab. Reload this page to play here.");
    } else if (wantConnection) {
      showConnectionLost("Reconnecting...");
      retryTimer = setTimeout(connect, Math.min(5000, 500 * 2 ** retryCount));
      retryCount += 1;
    }
  });
}

// Forget the current socket right away: a dead one can take minutes to
// report that it is closed.
function dropConnection() {
  clearTimeout(pongTimer);
  if (!ws) return;
  const old = ws;
  ws = null;
  old.close();
}

function checkConnection() {
  if (!wantConnection) return;
  if (!ws) {
    connect();
  } else if (ws.readyState === WebSocket.OPEN) {
    send({ type: "ping" });
    clearTimeout(pongTimer);
    pongTimer = setTimeout(() => {
      showConnectionLost("Reconnecting...");
      connect();
    }, PONG_TIMEOUT_MS);
  }
}

// The regular ping also keeps free hosting awake while people wait.
setInterval(checkConnection, PING_INTERVAL_MS);
// Back from another app (where the link was being sent): reconnect at once.
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") checkConnection();
});
window.addEventListener("online", checkConnection);

function showConnectionLost(text) {
  connectionStatus.textContent = text;
  connectionStatus.classList.remove("hidden");
}

function setJoining(joining) {
  joinButton.disabled = joining;
  joinButton.textContent = joining ? "Connecting..." : roomFromLink ? "Join the game" : "Create a game";
}

async function join() {
  localStorage.setItem("themind-name", nameInput.value.trim());
  joinError.textContent = "";
  setJoining(true);
  if (location.hostname.includes("ngrok")) {
    // A free ngrok tunnel blocks the WebSocket behind its warning page until
    // this request sets the cookie that skips it.
    await fetch("/", { headers: { "ngrok-skip-browser-warning": "true" } }).catch(() => {});
  }
  wantConnection = true;
  connect();
}

joinForm.addEventListener("submit", (evt) => {
  evt.preventDefault();
  join();
});

function onWelcome(msg) {
  state.myId = msg.id;
  retryCount = 0;
  sessionStorage.setItem(seatKey, msg.token);
  localStorage.setItem(seatKey, msg.token);
  history.replaceState(null, "", `/?room=${room}`);
  connectionStatus.classList.add("hidden");
  setJoining(false);
  draggingCard = null;
  if (msg.started) {
    state.locked = msg.locked;
    state.defeatReveal = null;
    defeatPanel.classList.add("hidden");
    setPhase("playing");
  } else if (state.phase !== "game_over") {
    setPhase("lobby");
  }
}

function onRefused(msg) {
  dropConnection();
  connectionStatus.classList.add("hidden");
  setPhase("join");
  if (msg.code === "in_progress") {
    joinError.textContent = "A game is in progress. You'll join automatically when it ends.";
    joinButton.textContent = "Waiting...";
    retryTimer = setTimeout(connect, BUSY_RETRY_MS);
  } else {
    wantConnection = false;
    joinError.textContent = msg.reason;
    setJoining(false);
  }
}

function handleMessage(msg) {
  switch (msg.type) {
    case "welcome":
      onWelcome(msg);
      break;

    case "join_refused":
      onRefused(msg);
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
        voteStatus.textContent = voteCountText();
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
      showBanner(`Level ${state.level}`, 2.0);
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
        const extra = msg.revealed.length ? `, revealed cards: ${msg.revealed.join(", ")}` : "";
        showBanner(`Mistake! Card ${msg.value} played too early${extra}`, 3.0);
      } else {
        showBanner(`Card ${msg.value} played!`, 1.5);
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
// Defeat reveal + blame vote
// --------------------------------------------------------------------

function voteCountText() {
  return `${state.votesCast} / ${state.players.filter((p) => p.connected).length} voted`;
}

function showDefeatPanel() {
  const reveal = state.defeatReveal;
  defeatTiming.textContent =
    reveal.seconds !== null
      ? `${reveal.seconds.toFixed(1)}s elapsed between the second-to-last card and the fatal card (${reveal.value}).`
      : `Fatal card: ${reveal.value}.`;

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
  voteStatus.textContent = voteCountText();
  voteSection.classList.remove("hidden");
  voteResultBox.classList.add("hidden");
  defeatPanel.classList.remove("hidden");
}

function showVoteResult(msg) {
  voteSection.classList.add("hidden");
  const lines = Object.entries(msg.tally)
    .sort((a, b) => b[1] - a[1])
    .map(([name, count]) => `${name} : ${count} vote${count > 1 ? "s" : ""}`);
  const blamedText = msg.blamed.length ? msg.blamed.join(" and ") : "no one (complete tie)";
  voteResultBox.innerHTML = "";
  const title = document.createElement("p");
  const strong = document.createElement("strong");
  strong.textContent = `Collective blame: ${blamedText}`; // names come from other players
  title.append(strong, " 🙈");
  voteResultBox.appendChild(title);
  for (const line of lines) {
    const p = document.createElement("p");
    p.textContent = line;
    voteResultBox.appendChild(p);
  }
  voteResultBox.classList.remove("hidden");
}

// --------------------------------------------------------------------
// Phases / screens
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
    gameoverTitle.textContent = state.gameOverWon ? "WON!" : "LOST...";
    gameoverSub.textContent = state.gameOverWon
      ? `All levels completed (level ${state.gameOverLevel})`
      : `Out of lives - level reached: ${state.gameOverLevel}`;
  }
}

function updateLobby() {
  playerList.innerHTML = "";
  for (const p of state.players) {
    const li = document.createElement("li");
    const shameTag = p.shame > 0 ? ` \u{1F648}${p.shame}` : "";
    li.textContent = p.name + (p.id === state.myId ? " (you)" : "") + shameTag + (p.connected ? "" : " (away)");
    li.classList.toggle("away", !p.connected);
    playerList.appendChild(li);
  }
  if (document.activeElement !== settingLives) settingLives.value = state.settings.starting_lives;
  if (document.activeElement !== settingLevel) settingLevel.value = state.settings.starting_level;

  const present = state.players.filter((p) => p.connected).length;
  const enoughPlayers = present >= 2;
  startButton.disabled = !enoughPlayers;
  startButton.textContent = enoughPlayers
    ? `Start the game (${present} players)`
    : "Waiting for a 2nd player...";
}

// --------------------------------------------------------------------
// Sharing the room
// --------------------------------------------------------------------

const roomLink = `${location.origin}/?room=${room}`;

function flashShareButton(text) {
  shareButton.textContent = text;
  setTimeout(() => (shareButton.textContent = shareLabel), 2000);
}

// Phones and tablets open their own share sheet (WhatsApp, Messages...);
// computers copy the link.
const useShareSheet = Boolean(navigator.share) && matchMedia("(pointer: coarse)").matches;
const shareLabel = useShareSheet ? "Send the link" : "Copy the link";

async function shareRoom() {
  if (useShareSheet) {
    try {
      await navigator.share({ title: "The Mind", text: "Join my game of The Mind!", url: roomLink });
    } catch (err) {
      // share sheet closed without sending
    }
    return;
  }
  try {
    await navigator.clipboard.writeText(roomLink);
    flashShareButton("Copied!");
  } catch (err) {
    // No clipboard access over plain http: select the link for a manual copy.
    shareLink.focus();
    shareLink.select();
    flashShareButton("Press Ctrl+C / Cmd+C");
  }
}

shareButton.addEventListener("click", shareRoom);
shareLink.addEventListener("focus", () => shareLink.select());

function setupSharing() {
  shareLink.value = roomLink;
  shareButton.textContent = shareLabel;
  shareQr.src = `/qr.svg?room=${room}`;
  if (["localhost", "127.0.0.1"].includes(location.hostname)) {
    shareNote.textContent =
      "This link only works on this computer. For people on your Wi-Fi, open the address shown in the server's terminal instead.";
  }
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
  sortToggle.textContent = state.sortDescending ? "Sort: descending" : "Sort: ascending";
  layoutHand(draggingCard);
});

function showBanner(text, seconds) {
  state.banner = text;
  state.bannerTimer = seconds;
}

// --------------------------------------------------------------------
// Player's hand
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
// Mouse / touch input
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
// Rendering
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

// Materializes a player's cards as a small fan (not just an abstract
// stack): card backs while hidden, faces once revealed at the end of a
// lost game.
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
    hudLevel.textContent = `Level ${state.level}`;
    hudLives.textContent = `Lives: ${state.lives}`;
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
    ctx.fillText(`${p.name} - ${p.cards_left} card${p.cards_left > 1 ? "s" : ""}${shameTag}${p.connected ? "" : " (away)"}`, seat.x, seat.y - 34);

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
    const label = state.countdownValue > 0 ? String(state.countdownValue) : "Go!";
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

nameInput.value = localStorage.getItem("themind-name") || "";
joinRoom.textContent = roomFromLink ? `You're invited to room ${room}` : "";
setJoining(false);
setupSharing();
// Page reloaded (phones do it on their own to save memory): take the seat back.
if (sessionStorage.getItem(seatKey) && nameInput.value) join();

// Expose state for debugging (browser console: window.__debugState)
window.__debugState = state;
