const express = require('express');
const http = require('http');
const WebSocket = require('ws');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({ server, path: '/ws' });

const PORT = process.env.PORT || 3000;
let UPLOAD_DIR = path.join(__dirname, 'uploads');

try {
  if (!fs.existsSync(UPLOAD_DIR)) {
    fs.mkdirSync(UPLOAD_DIR, { recursive: true });
  }
} catch (_err) {
  UPLOAD_DIR = path.join('/tmp', 'adyan-uploads');
  if (!fs.existsSync(UPLOAD_DIR)) {
    fs.mkdirSync(UPLOAD_DIR, { recursive: true });
  }
}

// Configure multer for picture uploads
const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOAD_DIR),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname) || '.png';
    const base = path.basename(file.originalname, ext).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 40);
    const uid = crypto.randomBytes(4).toString('hex');
    cb(null, `${Date.now()}-${uid}-${base}${ext}`);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 25 * 1024 * 1024, files: 500 },
  fileFilter: (_req, file, cb) => {
    if (file.mimetype && file.mimetype.startsWith('image/')) {
      cb(null, true);
    } else {
      cb(null, false);
    }
  }
});

app.use(express.json({ limit: '5mb' }));
app.use('/uploads', express.static(UPLOAD_DIR));
app.use(express.static(path.join(__dirname, 'public')));

// Routes for Admin and Forward-Facing Display
app.get('/', (_req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'admin.html'));
});

app.get('/admin', (_req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'admin.html'));
});

app.get('/display', (_req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'display.html'));
});

app.get('/scores', (_req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'scores.html'));
});

// Application State (Single Source of Truth)
function createDefaultParticipant(id, name) {
  return {
    id,
    name,
    score: 0,
    totalElapsedMs: 0,
    currentTurnMs: 0,
    lastTurnMs: null,
    stoppedAtMs: null,
    status: 'ready' // 'ready' | 'running' | 'paused' | 'stopped' | 'timeup'
  };
}

const state = {
  showTitle: 'ADYAN MYTC STOPWATCH',
  showSubtitle: 'Dual turn timer · Space / Enter to switch',
  mode: 'stopwatch', // 'stopwatch' | 'countdown'
  countdownDurationMs: 30000,
  soundEnabled: true,
  loudMode: false,
  masterVolume: 0.9,
  audioTarget: 'both', // 'both' | 'display' | 'admin'
  pointsPerCorrect: 1,
  showScoreboardOnDisplay: true,
  participants: {
    1: createDefaultParticipant(1, 'Participant 1'),
    2: createDefaultParticipant(2, 'Participant 2')
  },
  activeParticipant: null, // null | 1 | 2
  isRunning: false,
  lastTickAnchor: null,
  lastRecorded: {
    participantId: null,
    participantName: '',
    lastTurnMs: null,
    stoppedAtMs: null,
    message: 'Waiting for first turn stop...'
  },
  pictures: [], // Array of { id, name, url, folder, shown }
  activeFolder: 'ALL',
  currentPictureId: null,
  passStreak: 0,
  scoreHistory: [],
  turnHistory: [],
  turnCounter: 0,
  visualCue: null // { type, label, participantId, timestamp }
};

// Helper: get filtered pictures for activeFolder
function getActiveDeck() {
  if (state.activeFolder === 'ALL') return state.pictures;
  return state.pictures.filter((p) => p.folder === state.activeFolder);
}

function getCurrentPicture() {
  if (!state.currentPictureId) return null;
  return state.pictures.find((p) => p.id === state.currentPictureId) || null;
}

function getNextUnshownPicture() {
  const deck = getActiveDeck();
  if (deck.length === 0) return null;
  const unshown = deck.filter((p) => !p.shown && p.id !== state.currentPictureId);
  if (unshown.length > 0) {
    return unshown[0];
  }
  return null;
}

function advancePicture() {
  state.passStreak = 0;
  const deck = getActiveDeck();
  if (deck.length === 0) return null;

  // If no picture currently selected, pick first unshown or first in deck
  if (!state.currentPictureId) {
    const first = deck.find((p) => !p.shown) || deck[0];
    if (first) {
      first.shown = true;
      state.currentPictureId = first.id;
      return first;
    }
    return null;
  }

  const next = getNextUnshownPicture();
  if (next) {
    next.shown = true;
    state.currentPictureId = next.id;
    return next;
  }

  // All pictures in deck have been shown; stay on last or indicate deck complete
  return getCurrentPicture();
}

function commitElapsed() {
  if (!state.isRunning || !state.activeParticipant || !state.lastTickAnchor) return;
  const now = Date.now();
  const delta = Math.max(0, now - state.lastTickAnchor);
  const p = state.participants[state.activeParticipant];
  p.totalElapsedMs += delta;
  p.currentTurnMs += delta;
  state.lastTickAnchor = now;
}

function getClientCounts() {
  let admins = 0;
  let displays = 0;
  wss.clients.forEach((client) => {
    if (client.readyState === WebSocket.OPEN) {
      if (client.role === 'admin') admins++;
      else if (client.role === 'display') displays++;
    }
  });
  return { admins, displays };
}

function getPublicState() {
  const deck = getActiveDeck();
  const shownCount = deck.filter((p) => p.shown).length;
  const folders = Array.from(new Set(state.pictures.map((p) => p.folder))).sort();
  return {
    ...state,
    serverTime: Date.now(),
    folders,
    currentPicture: getCurrentPicture(),
    deckTotal: deck.length,
    deckShown: shownCount,
    clients: getClientCounts()
  };
}

function broadcastState() {
  const payload = JSON.stringify({
    type: 'STATE_SYNC',
    state: getPublicState()
  });
  wss.clients.forEach((client) => {
    if (client.readyState === WebSocket.OPEN) {
      client.send(payload);
    }
  });
}

function broadcastSound(soundId, extra = {}) {
  if (!state.soundEnabled && !extra.force) return;
  const payload = JSON.stringify({
    type: 'PLAY_SOUND',
    soundId,
    loud: extra.loud ?? state.loudMode,
    volume: state.masterVolume,
    target: state.audioTarget,
    timestamp: Date.now()
  });
  wss.clients.forEach((client) => {
    if (client.readyState === WebSocket.OPEN) {
      if (state.audioTarget === 'both' || client.role === state.audioTarget) {
        client.send(payload);
      }
    }
  });
}

function setVisualCue(type, label, participantId = null) {
  state.visualCue = {
    type,
    label,
    participantId,
    timestamp: Date.now()
  };
}

function pushScoreSnapshot() {
  if (!Array.isArray(state.scoreHistory)) state.scoreHistory = [];
  state.scoreHistory.push({
    p1: state.participants[1].score,
    p2: state.participants[2].score
  });
  if (state.scoreHistory.length > 100) state.scoreHistory.shift();
}

function addHistory(action, participantId, turnMs, stoppedAtMs) {
  state.turnCounter += 1;
  const p = state.participants[participantId];
  const pic = getCurrentPicture();
  state.turnHistory.unshift({
    id: state.turnCounter,
    turnNumber: state.turnCounter,
    timestamp: new Date().toISOString(),
    action,
    participantId,
    participantName: p ? p.name : `Participant ${participantId}`,
    pictureName: pic ? pic.name : 'No picture',
    folder: pic ? pic.folder : '-',
    turnMs: turnMs ?? 0,
    stoppedAtMs: stoppedAtMs ?? 0,
    p1Score: state.participants[1].score,
    p2Score: state.participants[2].score
  });
  if (state.turnHistory.length > 500) {
    state.turnHistory.length = 500;
  }
}

// Countdown watchdog (checks every 100ms when running in countdown mode)
setInterval(() => {
  if (!state.isRunning || state.mode !== 'countdown' || !state.activeParticipant || !state.lastTickAnchor) {
    return;
  }
  const p = state.participants[state.activeParticipant];
  const liveTurnMs = p.currentTurnMs + (Date.now() - state.lastTickAnchor);
  if (liveTurnMs >= state.countdownDurationMs) {
    commitElapsed();
    p.currentTurnMs = state.countdownDurationMs;
    p.lastTurnMs = p.currentTurnMs;
    p.stoppedAtMs = p.totalElapsedMs;
    p.status = 'timeup';
    state.isRunning = false;
    state.lastTickAnchor = null;
    state.lastRecorded = {
      participantId: p.id,
      participantName: p.name,
      lastTurnMs: p.lastTurnMs,
      stoppedAtMs: p.stoppedAtMs,
      message: `${p.name} time up!`
    };
    addHistory('Time Up', p.id, p.lastTurnMs, p.stoppedAtMs);
    setVisualCue('wrong', `TIME'S UP — ${p.name}`, p.id);
    broadcastSound('timeup', { loud: true });
    broadcastState();
  }
}, 100);

// Handle actions from Admin
function handleAction(action, payload = {}) {
  switch (action) {
    case 'START_OR_SWITCH': {
      // Space / Enter:
      // If not started yet -> start P1 and show first picture
      // If active -> stop current participant, record time, change picture, start next participant
      if (!state.activeParticipant) {
        if (!state.currentPictureId) {
          advancePicture();
        }
        state.activeParticipant = 1;
        state.isRunning = true;
        state.lastTickAnchor = Date.now();
        state.participants[1].currentTurnMs = 0;
        state.participants[1].status = 'running';
        state.participants[2].status = 'ready';
        broadcastSound('switch');
      } else {
        commitElapsed();
        const prevId = state.activeParticipant;
        const prevP = state.participants[prevId];
        prevP.lastTurnMs = prevP.currentTurnMs;
        prevP.stoppedAtMs = prevP.totalElapsedMs;
        prevP.status = 'stopped';

        state.lastRecorded = {
          participantId: prevId,
          participantName: prevP.name,
          lastTurnMs: prevP.lastTurnMs,
          stoppedAtMs: prevP.stoppedAtMs,
          message: `${prevP.name} stopped`
        };
        addHistory('Switch', prevId, prevP.lastTurnMs, prevP.stoppedAtMs);

        // Advance picture to next unshown
        advancePicture();

        // Start next participant
        const nextId = prevId === 1 ? 2 : 1;
        const nextP = state.participants[nextId];
        nextP.currentTurnMs = 0;
        nextP.status = 'running';
        state.activeParticipant = nextId;
        state.isRunning = true;
        state.lastTickAnchor = Date.now();
        broadcastSound('switch');
      }
      break;
    }

    case 'START_PARTICIPANT': {
      // Directly start a specific participant (e.g. start Participant 2 separately).
      const id = Number(payload.participantId);
      if (id !== 1 && id !== 2) break;
      const p = state.participants[id];
      if (state.activeParticipant === id && state.isRunning) break;

      if (!state.currentPictureId) {
        advancePicture();
      }

      const prevId = state.activeParticipant;
      if (prevId && prevId !== id) {
        commitElapsed();
        const prevP = state.participants[prevId];
        prevP.lastTurnMs = prevP.currentTurnMs;
        prevP.stoppedAtMs = prevP.totalElapsedMs;
        prevP.status = 'stopped';
        state.lastRecorded = {
          participantId: prevId,
          participantName: prevP.name,
          lastTurnMs: prevP.lastTurnMs,
          stoppedAtMs: prevP.stoppedAtMs,
          message: `${prevP.name} stopped — ${p.name} started`
        };
        addHistory('Switch', prevId, prevP.lastTurnMs, prevP.stoppedAtMs);
      }

      if (!(prevId === id && p.status === 'paused')) {
        p.currentTurnMs = 0;
      }
      p.status = 'running';
      state.activeParticipant = id;
      state.isRunning = true;
      state.lastTickAnchor = Date.now();
      state.passStreak = 0;
      setVisualCue('next', `${p.name} STARTED`, id);
      broadcastSound('switch');
      break;
    }

    case 'PASS': {
      // Pass: keeps image on first pass; second consecutive pass changes the image.
      const passNumber = (state.passStreak || 0) + 1;
      const changesImage = passNumber >= 2;
      if (!state.activeParticipant) {
        state.passStreak = passNumber;
        state.activeParticipant = 1;
        state.isRunning = true;
        state.lastTickAnchor = Date.now();
        state.participants[1].currentTurnMs = 0;
        state.participants[1].status = 'running';
        broadcastSound('pass');
      } else {
        commitElapsed();
        const prevId = state.activeParticipant;
        const prevP = state.participants[prevId];
        prevP.lastTurnMs = prevP.currentTurnMs;
        prevP.stoppedAtMs = prevP.totalElapsedMs;
        prevP.status = 'stopped';

        const nextId = prevId === 1 ? 2 : 1;
        const nextP = state.participants[nextId];

        let newPic = null;
        if (changesImage) {
          newPic = advancePicture();
          state.passStreak = 0;
        } else {
          state.passStreak = passNumber;
        }

        state.lastRecorded = {
          participantId: prevId,
          participantName: prevP.name,
          lastTurnMs: prevP.lastTurnMs,
          stoppedAtMs: prevP.stoppedAtMs,
          message: changesImage
            ? `${prevP.name} passed (new image)`
            : `${prevP.name} passed (image kept)`
        };
        addHistory('Pass', prevId, prevP.lastTurnMs, prevP.stoppedAtMs);

        nextP.currentTurnMs = 0;
        nextP.status = 'running';
        state.activeParticipant = nextId;
        state.isRunning = true;
        state.lastTickAnchor = Date.now();
        setVisualCue(
          'pass',
          changesImage
            ? `PASSED TO ${nextP.name}${newPic ? ` · NEW IMAGE: ${newPic.name}` : ''}`
            : `PASSED TO ${nextP.name}`,
          nextId
        );
        broadcastSound('pass');
      }
      break;
    }

    case 'NEXT_IMAGE': {
      // Next: participant REMAINS, picture CHANGES
      const pic = advancePicture();
      if (state.activeParticipant) {
        const p = state.participants[state.activeParticipant];
        const liveTurn = state.isRunning && state.lastTickAnchor
          ? p.currentTurnMs + (Date.now() - state.lastTickAnchor)
          : p.currentTurnMs;
        const liveTotal = state.isRunning && state.lastTickAnchor
          ? p.totalElapsedMs + (Date.now() - state.lastTickAnchor)
          : p.totalElapsedMs;
        addHistory('Next Picture', p.id, liveTurn, liveTotal);
      }
      if (pic) {
        setVisualCue('next', `NEXT: ${pic.name}`, state.activeParticipant);
      }
      broadcastSound('tick');
      break;
    }

    case 'PREV_IMAGE': {
      const deck = getActiveDeck();
      if (deck.length === 0) break;
      const idx = deck.findIndex((p) => p.id === state.currentPictureId);
      const prevIdx = idx > 0 ? idx - 1 : 0;
      if (deck[prevIdx]) {
        deck[prevIdx].shown = true;
        state.currentPictureId = deck[prevIdx].id;
        state.passStreak = 0;
      }
      break;
    }

    case 'SELECT_IMAGE': {
      const target = state.pictures.find((p) => p.id === payload.pictureId);
      if (target) {
        target.shown = true;
        state.currentPictureId = target.id;
        state.passStreak = 0;
      }
      break;
    }

    case 'PAUSE_RESUME': {
      if (!state.activeParticipant) break;
      const p = state.participants[state.activeParticipant];
      if (state.isRunning) {
        commitElapsed();
        state.isRunning = false;
        state.lastTickAnchor = null;
        p.status = 'paused';
        addHistory('Pause', p.id, p.currentTurnMs, p.totalElapsedMs);
      } else {
        state.isRunning = true;
        state.lastTickAnchor = Date.now();
        p.status = 'running';
      }
      break;
    }

    case 'RESET_TIMERS': {
      state.isRunning = false;
      state.lastTickAnchor = null;
      state.activeParticipant = null;
      for (const id of [1, 2]) {
        const name = state.participants[id].name;
        const score = state.participants[id].score;
        state.participants[id] = createDefaultParticipant(id, name);
        state.participants[id].score = score;
      }
      state.lastRecorded = {
        participantId: null,
        participantName: '',
        lastTurnMs: null,
        stoppedAtMs: null,
        message: 'Waiting for first turn stop...'
      };
      state.visualCue = null;
      state.passStreak = 0;
      break;
    }

    case 'RESET_ALL': {
      state.isRunning = false;
      state.lastTickAnchor = null;
      state.activeParticipant = null;
      for (const id of [1, 2]) {
        const name = state.participants[id].name;
        state.participants[id] = createDefaultParticipant(id, name);
      }
      state.lastRecorded = {
        participantId: null,
        participantName: '',
        lastTurnMs: null,
        stoppedAtMs: null,
        message: 'Waiting for first turn stop...'
      };
      state.turnHistory = [];
      state.turnCounter = 0;
      state.scoreHistory = [];
      state.pictures.forEach((p) => { p.shown = false; });
      state.currentPictureId = null;
      state.visualCue = null;
      state.passStreak = 0;
      break;
    }

    case 'RESET_SCORES': {
      if (state.participants[1].score !== 0 || state.participants[2].score !== 0) {
        pushScoreSnapshot();
      }
      state.participants[1].score = 0;
      state.participants[2].score = 0;
      state.visualCue = null;
      break;
    }

    case 'UNDO_SCORE': {
      if (!Array.isArray(state.scoreHistory) || state.scoreHistory.length === 0) break;
      const snapshot = state.scoreHistory.pop();
      state.participants[1].score = snapshot.p1;
      state.participants[2].score = snapshot.p2;
      setVisualCue('pass', `SCORES UNDONE · ${state.participants[1].score} - ${state.participants[2].score}`, null);
      break;
    }

    case 'RESET_DECK': {
      const deck = getActiveDeck();
      deck.forEach((p) => { p.shown = false; });
      state.currentPictureId = null;
      state.passStreak = 0;
      break;
    }

    case 'SHUFFLE_DECK': {
      // Fisher-Yates shuffle of pictures in state.pictures
      for (let i = state.pictures.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [state.pictures[i], state.pictures[j]] = [state.pictures[j], state.pictures[i]];
      }
      break;
    }

    case 'SET_ACTIVE_FOLDER': {
      state.activeFolder = payload.folder || 'ALL';
      state.passStreak = 0;
      const deck = getActiveDeck();
      if (deck.length > 0 && (!state.currentPictureId || !deck.some((p) => p.id === state.currentPictureId))) {
        const firstUnshown = deck.find((p) => !p.shown) || deck[0];
        state.currentPictureId = firstUnshown ? firstUnshown.id : null;
      } else if (deck.length === 0) {
        state.currentPictureId = null;
      }
      break;
    }

    case 'DELETE_FOLDER': {
      const folder = payload.folder;
      const toRemove = state.pictures.filter((p) => p.folder === folder);
      toRemove.forEach((p) => {
        const fp = path.join(UPLOAD_DIR, path.basename(p.url));
        if (fs.existsSync(fp)) {
          fs.unlink(fp, () => {});
        }
      });
      state.pictures = state.pictures.filter((p) => p.folder !== folder);
      if (state.activeFolder === folder) state.activeFolder = 'ALL';
      if (!state.pictures.some((p) => p.id === state.currentPictureId)) {
        state.currentPictureId = null;
      }
      break;
    }

    case 'CLEAR_PICTURES': {
      state.pictures.forEach((p) => {
        const fp = path.join(UPLOAD_DIR, path.basename(p.url));
        if (fs.existsSync(fp)) {
          fs.unlink(fp, () => {});
        }
      });
      state.pictures = [];
      state.currentPictureId = null;
      state.activeFolder = 'ALL';
      break;
    }

    case 'SET_MODE': {
      if (payload.mode === 'stopwatch' || payload.mode === 'countdown') {
        state.mode = payload.mode;
      }
      break;
    }

    case 'SET_COUNTDOWN_DURATION': {
      const ms = Number(payload.durationMs);
      if (Number.isFinite(ms) && ms >= 1000 && ms <= 3600000) {
        state.countdownDurationMs = Math.round(ms);
      }
      break;
    }

    case 'UPDATE_PARTICIPANT': {
      const id = Number(payload.id);
      if (id !== 1 && id !== 2) break;
      const p = state.participants[id];
      if (typeof payload.name === 'string') {
        p.name = payload.name.trim() || `Participant ${id}`;
      }
      const scoreDelta = typeof payload.scoreDelta === 'number' && payload.scoreDelta !== 0;
      const scoreSet = typeof payload.score === 'number';
      if (scoreDelta || scoreSet) pushScoreSnapshot();
      if (typeof payload.scoreDelta === 'number') {
        p.score = Math.max(0, p.score + payload.scoreDelta);
      }
      if (typeof payload.score === 'number') {
        p.score = Math.max(0, Math.round(payload.score));
      }
      break;
    }

    case 'MARK_CORRECT': {
      const id = Number(payload.participantId || state.activeParticipant || 1);
      const p = state.participants[id];
      if (!p) break;
      const pts = Number(payload.points ?? state.pointsPerCorrect) || 1;
      pushScoreSnapshot();
      p.score += pts;
      setVisualCue('correct', `CORRECT! +${pts} (${p.name})`, id);
      broadcastSound(payload.loud ? 'correct_loud' : 'correct', { loud: !!payload.loud });
      addHistory(`Correct (+${pts})`, id, p.currentTurnMs, p.totalElapsedMs);
      if (payload.advancePicture) {
        advancePicture();
      }
      break;
    }

    case 'MARK_WRONG': {
      const id = Number(payload.participantId || state.activeParticipant || 1);
      const p = state.participants[id];
      if (!p) break;
      if (state.activeParticipant) commitElapsed();
      setVisualCue('wrong', `WRONG! (${p.name})`, id);
      broadcastSound(payload.loud ? 'wrong_loud' : 'wrong', { loud: !!payload.loud });
      addHistory('Wrong', id, p.currentTurnMs, p.totalElapsedMs);
      if (state.activeParticipant) {
        const prevId = state.activeParticipant;
        const prevP = state.participants[prevId];
        prevP.lastTurnMs = prevP.currentTurnMs;
        prevP.stoppedAtMs = prevP.totalElapsedMs;
        prevP.status = 'paused';
        const nextId = prevId === 1 ? 2 : 1;
        const nextP = state.participants[nextId];
        nextP.currentTurnMs = 0;
        nextP.status = 'running';
        state.activeParticipant = nextId;
        state.isRunning = true;
        state.lastTickAnchor = Date.now();
        state.passStreak = 0;
        state.lastRecorded = {
          participantId: prevId,
          participantName: prevP.name,
          lastTurnMs: prevP.lastTurnMs,
          stoppedAtMs: prevP.stoppedAtMs,
          message: `${prevP.name} wrong — paused, ${nextP.name} up`
        };
      }
      break;
    }

    case 'TRIGGER_SOUND': {
      const soundId = payload.soundId || 'buzzer';
      if (soundId.includes('buzzer') || soundId === 'horn') {
        setVisualCue('buzzer', payload.label || 'BUZZER!', state.activeParticipant);
      } else if (soundId.includes('correct')) {
        setVisualCue('correct', payload.label || 'CORRECT!', state.activeParticipant);
      } else if (soundId.includes('wrong')) {
        setVisualCue('wrong', payload.label || 'WRONG!', state.activeParticipant);
      }
      broadcastSound(soundId, { loud: !!payload.loud, force: true });
      break;
    }

    case 'UPDATE_SETTINGS': {
      if (typeof payload.showTitle === 'string') state.showTitle = payload.showTitle;
      if (typeof payload.showSubtitle === 'string') state.showSubtitle = payload.showSubtitle;
      if (typeof payload.soundEnabled === 'boolean') state.soundEnabled = payload.soundEnabled;
      if (typeof payload.loudMode === 'boolean') state.loudMode = payload.loudMode;
      if (typeof payload.masterVolume === 'number') state.masterVolume = Math.max(0, Math.min(1, payload.masterVolume));
      if (['both', 'display', 'admin'].includes(payload.audioTarget)) state.audioTarget = payload.audioTarget;
      if (typeof payload.pointsPerCorrect === 'number') state.pointsPerCorrect = Math.max(1, Math.round(payload.pointsPerCorrect));
      if (typeof payload.showScoreboardOnDisplay === 'boolean') state.showScoreboardOnDisplay = payload.showScoreboardOnDisplay;
      break;
    }

    default:
      break;
  }

  broadcastState();
}

// Upload endpoint supporting folder structure
app.post('/api/upload', upload.array('files', 500), (req, res) => {
  try {
    let relativePaths = [];
    if (req.body.relativePaths) {
      relativePaths = JSON.parse(req.body.relativePaths);
    }

    const added = [];
    const files = req.files || [];

    files.forEach((file, index) => {
      const rel = relativePaths[index] || file.originalname;
      const parts = rel.split('/').filter(Boolean);
      // If uploaded as folder/file.jpg -> folder = folder; if nested a/b/file.jpg -> a/b
      let folder = 'General';
      if (parts.length >= 2) {
        folder = parts.slice(0, -1).join(' / ');
      } else if (req.body.folderName && req.body.folderName.trim()) {
        folder = req.body.folderName.trim();
      }

      const pic = {
        id: crypto.randomBytes(6).toString('hex'),
        name: path.basename(rel),
        url: `/uploads/${file.filename}`,
        folder,
        shown: false
      };
      state.pictures.push(pic);
      added.push(pic);
    });

    // Natural sort newly added pictures by folder then name
    state.pictures.sort((a, b) => {
      if (a.folder !== b.folder) return a.folder.localeCompare(b.folder);
      return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
    });

    // If no current picture is set, set the first one (without marking shown until started, or show it if desired)
    if (!state.currentPictureId && added.length > 0) {
      const deck = getActiveDeck();
      if (deck.length > 0) {
        state.currentPictureId = deck[0].id;
      }
    }

    broadcastState();
    res.json({ ok: true, addedCount: added.length, totalCount: state.pictures.length });
  } catch (err) {
    console.error('Upload error:', err);
    res.status(500).json({ ok: false, error: err.message });
  }
});

// WebSocket connection handling
wss.on('connection', (ws, req) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  ws.role = url.searchParams.get('role') === 'display' ? 'display' : 'admin';

  // Send immediate full state
  ws.send(JSON.stringify({
    type: 'STATE_SYNC',
    state: getPublicState()
  }));

  // Notify everyone of updated client count
  broadcastState();

  ws.on('message', (raw) => {
    try {
      const msg = JSON.parse(raw.toString());
      if (msg.type === 'ACTION') {
        handleAction(msg.action, msg.payload);
      }
    } catch (e) {
      console.error('WS message parse error:', e);
    }
  });

  ws.on('close', () => {
    broadcastState();
  });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Adyan Show App running at http://localhost:${PORT}`);
  console.log(`  Admin Dashboard:        http://localhost:${PORT}/admin`);
  console.log(`  Forward-Facing Display: http://localhost:${PORT}/display`);
});
