"use strict";

const MOVE_SEND_MS = 30; // the hand's position is sent about 30 times a second
const DEFEAT_SILENCE_MS = 1300; // between the card that loses the game and the announcement
const PLAY_ANSWER_MS = 1200; // after that, an unanswered card goes back to the hand

const overlayJoin = document.getElementById("overlay-join");
const overlayLobby = document.getElementById("overlay-lobby");
const overlayGameOver = document.getElementById("overlay-gameover");
const gameScreen = document.getElementById("game-screen");

const joinForm = document.getElementById("join-form");
const nameInput = document.getElementById("name-input");
const joinError = document.getElementById("join-error");
const joinButton = joinForm.querySelector("button");
const joinCharacters = document.getElementById("join-characters");
const joinRoom = document.getElementById("join-room");
const connectionStatus = document.getElementById("connection-status");

const shareLink = document.getElementById("share-link");
const shareButton = document.getElementById("share-button");
const shareQr = document.getElementById("share-qr");
const shareNote = document.getElementById("share-note");

const playerList = document.getElementById("player-list");
const animalPicker = document.getElementById("animal-picker");
const settingLives = document.getElementById("setting-lives");
const settingLevel = document.getElementById("setting-level");
const startButton = document.getElementById("start-button");

const gameoverTitle = document.getElementById("gameover-title");
const gameoverSub = document.getElementById("gameover-sub");
const gameoverCharacters = document.getElementById("gameover-characters");
const replayButton = document.getElementById("replay-button");

const hudLevel = document.getElementById("hud-level");
const hudLives = document.getElementById("hud-lives");
const sortToggle = document.getElementById("sort-toggle");
const bannerEl = document.getElementById("banner");
const bannerTitle = document.getElementById("banner-title");
const bannerSub = document.getElementById("banner-sub");
const bannerCards = document.getElementById("banner-cards");

const chatPanel = document.getElementById("chat-panel");
const chatToggle = document.getElementById("chat-toggle");
const chatClose = document.getElementById("chat-close");
const chatUnread = document.getElementById("chat-unread");
const chatMessages = document.getElementById("chat-messages");
const chatForm = document.getElementById("chat-form");
const chatInput = document.getElementById("chat-input");

const defeatPanel = document.getElementById("defeat-panel");
const defeatReport = document.getElementById("defeat-report");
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
  sortDescending: false,
  gameOverWon: false,
  gameOverLevel: 0,
  locked: false,
  hintVisible: false, // how to play, until the first card of a game
  defeatReveal: null,
  awaitingVotes: false,
  votesCast: 0,
  myVote: null,
};

let countdownTimer = null;

function startCountdown(seconds) {
  clearInterval(countdownTimer);
  let left = seconds;
  const tick = () => {
    if (left <= 0) {
      clearInterval(countdownTimer);
      return;
    }
    Table.showBigText(String(left), 0.95);
    left -= 1;
  };
  tick();
  countdownTimer = setInterval(tick, 1000);
}

let draggingCard = null;
let hoveredCard = null;
let lastSentMove = null;
let lastSentAt = 0;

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
      animal: localStorage.getItem("mindze-animal"),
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
  clearTimeout(defeatTimer);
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
      if (msg.started) Table.syncPile(msg.pile);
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

    case "move": {
      const mover = state.players.find((p) => p.id === msg.id);
      if (mover) Object.assign(mover, { pushing: msg.pushing, progress: msg.progress, lateral: msg.lateral });
      break;
    }

    case "level_countdown":
      onLevelCountdown(msg);
      break;

    case "level_go":
      state.locked = false;
      Table.showBigText("Go", 0.7);
      break;

    case "hand":
      reconcileHand(msg.hand);
      break;

    case "play_result":
      onPlayResult(msg);
      break;

    case "defeat_reveal":
      state.defeatReveal = msg;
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
      appendChatMessage(msg.name, msg.text, msg.id);
      break;
  }
}

function findPlayer(id) {
  return state.players.find((p) => p.id === id) || { name: "Someone", animal: "cat" };
}

function nameOrYou(id) {
  return id === state.myId ? "You" : findPlayer(id).name;
}

function onLevelCountdown(msg) {
  const cleared = state.phase === "playing" && msg.level > state.level;
  if (!cleared) state.hintVisible = true;
  state.level = msg.level;
  state.lives = msg.lives;
  state.pile = [];
  Table.clearPile(cleared ? 0.9 : 0);
  draggingCard = null;
  state.locked = true;
  state.defeatReveal = null;
  state.myVote = null;
  defeatPanel.classList.add("hidden");
  setPhase("playing");
  if (cleared && performance.now() - mistakeAt < 500) {
    // The mistake also ended the level: keep saying what happened.
    bannerSub.textContent += ` Next: level ${msg.level}.`;
  } else if (cleared) {
    showBanner({ title: `Level ${msg.level - 1} cleared`, sub: `Stay focused. Level ${msg.level}.`, tone: "good", seconds: 2.4 });
    Table.setMoodForAll("proud", 1.6);
  } else {
    showBanner({ title: `Level ${msg.level}`, sub: "Nobody breathes.", seconds: 2.4 });
  }
  startCountdown(msg.seconds);
}

let mistakeAt = -Infinity;
let defeatTimer = null;

function onPlayResult(msg) {
  state.hintVisible = false;
  const mine = msg.player === state.myId;
  const card = mine && state.hand.find((c) => c.value === msg.value);
  Table.cardPlayed(msg.value, msg.player, card && card.move);
  if (!msg.mistake) {
    Table.setMoodForAll("relief", 0.8);
    return;
  }
  mistakeAt = performance.now();
  if (msg.defeated) {
    // The card lands, and for a moment nothing else happens.
    state.locked = true;
    clearTimeout(defeatTimer);
    defeatTimer = setTimeout(() => {
      state.lives = 0;
      announceMistake(msg, "No lives left.");
    }, DEFEAT_SILENCE_MS);
  } else {
    announceMistake(msg, "Too early.");
  }
}

function announceMistake(msg, title) {
  Table.shake();
  Table.setMoodForAll("shock", 2.5);
  showBanner({
    title,
    sub: `${nameOrYou(msg.player)} played ${msg.value}, but someone had lower:`,
    cards: msg.revealed,
    tone: "bad",
    seconds: 3.4,
  });
}

function miniCard(value) {
  const el = document.createElement("span");
  el.className = "mini-card";
  el.textContent = value;
  return el;
}

function portrait(id, mood) {
  const img = document.createElement("img");
  img.className = "portrait";
  img.alt = "";
  img.src = portraitUrl(findPlayer(id).animal, mood);
  return img;
}

let unread = 0;

function setUnread(count) {
  unread = count;
  chatUnread.textContent = count > 9 ? "9+" : count;
  chatUnread.classList.toggle("hidden", count === 0);
}

function appendChatMessage(name, text, id) {
  const mine = id === state.myId;
  const div = document.createElement("div");
  div.className = "chat-msg" + (mine ? " mine" : "");
  const body = document.createElement("div");
  const nameSpan = document.createElement("span");
  nameSpan.className = "chat-name";
  nameSpan.textContent = name;
  body.append(nameSpan, text);
  div.append(portrait(id), body);
  chatMessages.appendChild(div);
  chatMessages.scrollTop = chatMessages.scrollHeight;
  if (!mine) {
    Table.say(id, text, 3 + Math.min(4, text.length / 20));
    // The panel is always open on large screens, where the button is hidden.
    if (!chatPanel.classList.contains("expanded")) setUnread(unread + 1);
  }
}

chatForm.addEventListener("submit", (evt) => {
  evt.preventDefault();
  const text = chatInput.value.trim();
  if (!text) return;
  send({ type: "chat", text });
  chatInput.value = "";
});

function openChat(open) {
  chatPanel.classList.toggle("expanded", open);
  setUnread(0);
  if (open) chatMessages.scrollTop = chatMessages.scrollHeight;
}

chatToggle.addEventListener("click", () => openChat(true));
chatClose.addEventListener("click", () => openChat(false));

// --------------------------------------------------------------------
// Defeat reveal + blame vote
// --------------------------------------------------------------------

function voteCountText() {
  return `${state.votesCast} / ${state.players.filter((p) => p.connected).length} voted`;
}

function paragraph(...content) {
  const p = document.createElement("p");
  p.append(...content);
  return p;
}

function bold(text) {
  const el = document.createElement("strong");
  el.textContent = text;
  return el;
}

function describePosition(percent) {
  if (percent < 20) return "still at the edge of the table";
  if (percent < 50) return "partway";
  if (percent < Table.PLAY_PERCENT) return "well forward";
  return "over the pile, ready to drop";
}

// Where a card was between the edge of the table and its center.
function positionGauge(percent) {
  const gauge = document.createElement("div");
  gauge.className = "gauge";
  const track = document.createElement("div");
  track.className = "gauge-track";
  const mark = document.createElement("i");
  mark.style.left = `${percent}%`;
  track.append(mark);
  gauge.append("Edge", track, "Center");
  return gauge;
}

// What everyone needs to know to vote: who played what, when, and what the
// player with the right card was doing.
function mistakeReport({ player, value, previous, seconds, right_card: rightCard, hands }) {
  const time = `${seconds.toFixed(1)} s`;
  const lines = [
    previous === null
      ? paragraph(bold(nameOrYou(player)), " opened the level with ", miniCard(value), ` after ${time}.`)
      : paragraph(bold(nameOrYou(player)), " placed ", miniCard(value), `, ${time} after `, miniCard(previous)),
  ];
  const holder = hands.find((h) => h.hand.includes(rightCard));
  const themselves = holder.id === player;
  lines.push(paragraph(bold(nameOrYou(holder.id)), themselves ? " also had the right card: " : " had the right card: ", miniCard(rightCard)));
  if (themselves) return lines;

  const onTable = holder.on_table;
  if (!onTable) {
    lines.push(paragraph("It was still in hand, not on the table."));
    return lines;
  }
  const where = [bold(`${onTable.percent}%`), ` of the way to the center: ${describePosition(onTable.percent)}.`];
  if (onTable.value === rightCard) {
    lines.push(paragraph("It was on the table, ", ...where));
  } else if (onTable.value === null) {
    lines.push(paragraph("They had a card on the table, ", ...where));
  } else {
    lines.push(paragraph("It was still in hand. The card on the table was ", miniCard(onTable.value), ", ", ...where));
  }
  lines.push(positionGauge(onTable.percent));
  return lines;
}

function addVoteChoice(targetId, ...content) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.append(...content);
  btn.addEventListener("click", () => {
    state.myVote = targetId;
    send({ type: "vote", target_id: targetId });
    [...voteButtons.children].forEach((b) => b.classList.remove("selected"));
    btn.classList.add("selected");
  });
  voteButtons.appendChild(btn);
  return btn;
}

function showDefeatPanel() {
  const reveal = state.defeatReveal;
  clearTimeout(defeatTimer);
  hideBanner();
  defeatReport.replaceChildren(...mistakeReport(reveal));

  // Each choice shows what that player was holding. The cards that should
  // have come before the fatal one stand out.
  voteButtons.innerHTML = "";
  for (const p of state.players) {
    const held = reveal.hands.find((h) => h.id === p.id);
    const name = document.createElement("span");
    name.className = "vote-name";
    name.textContent = p.name;
    const note = document.createElement("small");
    if (p.id === reveal.player) note.textContent = `Played ${reveal.value}`;
    else if (held && held.on_table) note.textContent = `${held.on_table.value ?? "A card"} out, ${held.on_table.percent}%`;
    else note.textContent = "No card out";
    name.append(note);
    const cards = document.createElement("span");
    cards.className = "vote-cards";
    for (const value of held ? held.hand : []) {
      const el = miniCard(value);
      el.classList.toggle("lower", value < reveal.value);
      cards.appendChild(el);
    }
    addVoteChoice(p.id, portrait(p.id), name, cards);
  }
  addVoteChoice(null, "Nobody's fault (blank vote)").classList.add("blank");
  voteStatus.textContent = voteCountText();
  voteSection.classList.remove("hidden");
  voteResultBox.classList.add("hidden");
  defeatPanel.classList.remove("hidden");
  defeatPanel.scrollTop = 0;
}

function showVoteResult(msg) {
  voteSection.classList.add("hidden");
  const lines = Object.entries(msg.tally)
    .sort((a, b) => b[1] - a[1])
    .map(([name, count]) => `${name}: ${count} vote${count > 1 ? "s" : ""}`);
  if (msg.blank) lines.push(`Blank: ${msg.blank} vote${msg.blank > 1 ? "s" : ""}`);
  voteResultBox.innerHTML = "";
  const title = document.createElement("p");
  const strong = document.createElement("strong");
  // textContent: names come from other players
  strong.textContent = msg.blamed.length ? `Collective blame: ${msg.blamed.join(" and ")} 🙈` : "It's nobody's fault.";
  title.append(strong);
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
  // The table stays visible behind the end of a game.
  gameScreen.classList.toggle("hidden", phase !== "playing" && phase !== "game_over");

  document.body.classList.toggle("with-chat", phase !== "join");
  chatPanel.classList.toggle("hidden", phase === "join");

  if (phase !== "playing") {
    defeatPanel.classList.add("hidden");
    hideBanner();
  }
  if (phase === "lobby") {
    updateLobby();
    state.defeatReveal = null;
    state.myVote = null;
  }
  if (phase === "game_over") {
    const won = state.gameOverWon;
    overlayGameOver.classList.toggle("won", won);
    gameoverTitle.textContent = won ? "One single mind." : "Out of sync.";
    gameoverSub.textContent = won
      ? `Every level completed, up to level ${state.gameOverLevel}.`
      : `You reached level ${state.gameOverLevel}. Again. Seriously, this time.`;
    gameoverCharacters.replaceChildren(...state.players.map((p) => portrait(p.id, won ? "proud" : "sad")));
    if (won) Table.setMoodForAll("proud", 60);
  }
}

function updateLobby() {
  playerList.innerHTML = "";
  for (const p of state.players) {
    const li = document.createElement("li");
    const shameTag = p.shame > 0 ? ` \u{1F648}${p.shame}` : "";
    const label = p.name + (p.id === state.myId ? " (you)" : "") + shameTag + (p.connected ? "" : " (away)");
    li.append(portrait(p.id, p.connected ? "focus" : "sleep"), label);
    li.classList.toggle("away", !p.connected);
    playerList.appendChild(li);
  }
  updateAnimalPicker();
  if (document.activeElement !== settingLives) settingLives.value = state.settings.starting_lives;
  if (document.activeElement !== settingLevel) settingLevel.value = state.settings.starting_level;

  const present = state.players.filter((p) => p.connected).length;
  const enoughPlayers = present >= 2;
  startButton.disabled = !enoughPlayers;
  startButton.textContent = enoughPlayers
    ? `Start (${present} players)`
    : "Waiting for a 2nd player...";
}

const animalButtons = new Map();
for (const [key, { name }] of Object.entries(ANIMALS)) {
  const button = document.createElement("button");
  button.type = "button";
  button.title = name;
  const img = document.createElement("img");
  img.alt = name;
  img.src = portraitUrl(key);
  button.append(img);
  button.addEventListener("click", () => {
    localStorage.setItem("mindze-animal", key);
    send({ type: "animal", animal: key });
  });
  animalPicker.append(button);
  animalButtons.set(key, button);
}

function updateAnimalPicker() {
  for (const [key, button] of animalButtons) {
    const owner = state.players.find((p) => p.animal === key);
    const mine = Boolean(owner) && owner.id === state.myId;
    button.disabled = Boolean(owner) && !mine;
    button.setAttribute("aria-pressed", mine);
  }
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
      await navigator.share({ title: "MINDZE", text: "Join my game of MINDZE!", url: roomLink });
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
  sortToggle.textContent = state.sortDescending ? "100→1" : "1→100";
  layoutHand();
});

let bannerTimer = null;

function hideBanner() {
  clearTimeout(bannerTimer);
  bannerEl.classList.add("hidden");
}

function showBanner({ title, sub = "", cards = [], tone = "", seconds }) {
  bannerTitle.textContent = title;
  bannerSub.textContent = sub;
  const lowest = [...cards].sort((a, b) => a - b).slice(0, 10);
  bannerCards.replaceChildren(...lowest.map(miniCard));
  if (cards.length > lowest.length) bannerCards.append(`+ ${cards.length - lowest.length}`);
  bannerEl.className = tone;
  // Restart the entrance animation, even over a previous message.
  bannerEl.style.animation = "none";
  void bannerEl.offsetWidth;
  bannerEl.style.animation = "";
  clearTimeout(bannerTimer);
  bannerTimer = setTimeout(hideBanner, seconds * 1000);
}

let shownLives = null;

function updateHud() {
  hudLevel.textContent = `Level ${state.level}`;
  if (state.lives === shownLives) return;
  hudLives.classList.toggle("hit", shownLives !== null && state.lives < shownLives);
  shownLives = state.lives;
  hudLives.setAttribute("aria-label", `Lives: ${state.lives}`);
  hudLives.replaceChildren();
  const compact = state.lives > (window.innerWidth <= 480 ? 3 : 5);
  const hearts = compact ? 1 : Math.max(1, state.lives);
  for (let i = 0; i < hearts; i++) {
    const heart = document.createElement("i");
    heart.className = state.lives > 0 ? "heart" : "heart lost";
    hudLives.appendChild(heart);
  }
  if (compact) hudLives.append(`× ${state.lives}`);
}

// --------------------------------------------------------------------
// Player's hand
// --------------------------------------------------------------------

function layoutHand() {
  const others = state.hand
    .filter((c) => c !== draggingCard)
    .sort((a, b) => (state.sortDescending ? b.value - a.value : a.value - b.value));
  Table.handSlots(others.length).forEach((slot, i) => {
    others[i].tx = slot.x;
    others[i].ty = slot.y;
    others[i].tangle = slot.angle;
  });
  // Drawn, and picked, in the order they overlap.
  state.hand = draggingCard ? [...others, draggingCard] : others;
}

function reconcileHand(values) {
  const existing = new Map(state.hand.map((c) => [c.value, c]));
  state.hand = values.map((value) => existing.get(value) || { value, x: null, y: null, angle: 0 });
  if (!state.hand.includes(draggingCard)) draggingCard = null;
  hoveredCard = null;
  layoutHand();
}

// --------------------------------------------------------------------
// Mouse / touch input
// --------------------------------------------------------------------

function getCanvasPos(evt) {
  const rect = Table.canvas.getBoundingClientRect();
  return { x: evt.clientX - rect.left, y: evt.clientY - rect.top };
}

Table.canvas.addEventListener("pointerdown", (evt) => {
  if (state.phase !== "playing" || state.locked || draggingCard) return;
  const card = Table.cardAt(state.hand, getCanvasPos(evt));
  if (!card || card.playedAt) return;
  draggingCard = card;
  hoveredCard = null;
  card.angle = 0;
  card.move = null;
  lastSentMove = null;
  Table.canvas.setPointerCapture(evt.pointerId);
  layoutHand();
});

Table.canvas.addEventListener("pointermove", (evt) => {
  const pos = getCanvasPos(evt);
  if (!draggingCard) {
    if (evt.pointerType === "mouse") {
      hoveredCard = Table.cardAt(state.hand, pos);
      Table.canvas.style.cursor = hoveredCard ? "grab" : "";
    }
    return;
  }
  draggingCard.x = pos.x;
  // Keep the card visible above the finger.
  draggingCard.y = pos.y - (evt.pointerType === "touch" ? Table.handCardSize().h * 0.35 : 0);
});

function endDrag(play) {
  if (!draggingCard) return;
  const card = draggingCard;
  const move = Table.toMove(card);
  draggingCard = null;
  if (play && Table.isOnPile(move)) {
    card.move = move;
    card.playedAt = performance.now();
    send({ type: "push", value: card.value, ...move }); // the others see it leave from the right place
    send({ type: "play", value: card.value });
  } else {
    send({ type: "release" });
  }
  layoutHand();
}

Table.canvas.addEventListener("pointerup", () => endDrag(true));
Table.canvas.addEventListener("pointercancel", () => endDrag(false));

function sendMove(now) {
  if (!draggingCard || now - lastSentAt < MOVE_SEND_MS) return;
  const move = Table.toMove(draggingCard);
  if (lastSentMove && move.progress === lastSentMove.progress && move.lateral === lastSentMove.lateral) return;
  send({ type: "push", value: draggingCard.value, ...move });
  lastSentMove = move;
  lastSentAt = now;
}

// --------------------------------------------------------------------
// Animation loop
// --------------------------------------------------------------------

let lastFrameTime = performance.now();
let tableView = null;

function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.max(0, Math.min(0.05, (now - lastFrameTime) / 1000));
  lastFrameTime = now;
  if (state.phase !== "playing" && state.phase !== "game_over") return;

  sendMove(now);
  updateHud();
  if (Table.resize()) layoutHand();
  for (const c of state.hand) {
    if (c.playedAt && now - c.playedAt > PLAY_ANSWER_MS) c.playedAt = 0;
  }

  // Players in the order they sit, starting from your left.
  const me = state.players.findIndex((p) => p.id === state.myId);
  const others = [...state.players.slice(me + 1), ...state.players.slice(0, Math.max(0, me))];
  tableView = {
    others,
    myId: state.myId,
    animal: findPlayer(state.myId).animal,
    hand: state.hand,
    dragging: draggingCard,
    hovered: hoveredCard,
    revealed: new Map(state.defeatReveal ? state.defeatReveal.hands.map((h) => [h.id, h.hand]) : []),
    defeated: Boolean(state.defeatReveal),
    hint: state.hintVisible && !state.locked && !draggingCard ? "Push a card toward the middle" : "",
  };
  Table.render(tableView, dt);
}

requestAnimationFrame(frame);

// Cards drawn before the font arrives would keep the wrong one.
document.fonts.load(`800 20px ${FONT}`).then(() => {
  cardFaces.clear();
}).catch(() => {});

for (const el of document.querySelectorAll(".logo")) el.src = logoUrl(COLORS.paper, COLORS.wall);
document.getElementById("favicon").href = logoUrl(COLORS.paper, COLORS.ink);

joinCharacters.append(...["fox", "owl", "panda", "rabbit", "frog"].map((key) => {
  const img = document.createElement("img");
  img.className = "portrait";
  img.alt = "";
  img.src = portraitUrl(key);
  return img;
}));

nameInput.value = localStorage.getItem("themind-name") || "";
joinRoom.textContent = roomFromLink ? `You're invited to room ${room}` : "No talking. No signs. Just one mind.";
setJoining(false);
setupSharing();
// Page reloaded (phones do it on their own to save memory): take the seat back.
if (sessionStorage.getItem(seatKey) && nameInput.value) join();

// Expose state for debugging (browser console: window.__debugState)
window.__debugState = state;
window.__pushedCards = () => Table.pushedCards(tableView);
