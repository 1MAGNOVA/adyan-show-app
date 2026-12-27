// Client-side Show Engine for Vercel / Static deployments
// Uses IndexedDB for picture folder storage + BroadcastChannel & localStorage for real-time multi-tab/multi-window sync

(() => {
  const DB_NAME = 'AdyanShowDB';
  const DB_VERSION = 1;
  const STORE_NAME = 'images';
  const STATE_KEY = 'adyan_show_state_v1';
  const CHANNEL_NAME = 'adyan_show_channel';

  const objectUrlCache = new Map();

  function openDB() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function saveImageToDB(id, blob) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put({ id, blob });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async function getImageUrlFromDB(id) {
    if (objectUrlCache.has(id)) return objectUrlCache.get(id);
    const db = await openDB();
    return new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(id);
      req.onsuccess = () => {
        if (req.result && req.result.blob) {
          const url = URL.createObjectURL(req.result.blob);
          objectUrlCache.set(id, url);
          resolve(url);
        } else {
          resolve('');
        }
      };
      req.onerror = () => resolve('');
    });
  }

  async function deleteImageFromDB(id) {
    if (objectUrlCache.has(id)) {
      URL.revokeObjectURL(objectUrlCache.get(id));
      objectUrlCache.delete(id);
    }
    const db = await openDB();
    return new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  }

  async function clearImagesDB() {
    objectUrlCache.forEach((url) => URL.revokeObjectURL(url));
    objectUrlCache.clear();
    const db = await openDB();
    return new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  }

  function createDefaultParticipant(id, name) {
    return {
      id,
      name,
      score: 0,
      totalElapsedMs: 0,
      currentTurnMs: 0,
      lastTurnMs: null,
      stoppedAtMs: null,
      status: 'ready'
    };
  }

  function createInitialState() {
    return {
      showTitle: 'ADYAN MYTC STOPWATCH',
      showSubtitle: 'Dual turn timer · Space / Enter to switch',
      mode: 'stopwatch',
      countdownDurationMs: 30000,
      soundEnabled: true,
      loudMode: false,
      masterVolume: 0.9,
      audioTarget: 'both',
      pointsPerCorrect: 1,
      showScoreboardOnDisplay: true,
      participants: {
        1: createDefaultParticipant(1, 'Participant 1'),
        2: createDefaultParticipant(2, 'Participant 2')
      },
      activeParticipant: null,
      isRunning: false,
      lastTickAnchor: null,
      lastRecorded: {
        participantId: null,
        participantName: '',
        lastTurnMs: null,
        stoppedAtMs: null,
        message: 'Waiting for first turn stop...'
      },
      pictures: [],
      activeFolder: 'ALL',
      currentPictureId: null,
      turnHistory: [],
      turnCounter: 0,
      visualCue: null
    };
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STATE_KEY);
      if (raw) {
        return { ...createInitialState(), ...JSON.parse(raw) };
      }
    } catch (_e) {}
    return createInitialState();
  }

  function persistState(state) {
    try {
      localStorage.setItem(STATE_KEY, JSON.stringify(state));
    } catch (_e) {}
  }

  function uid() {
    return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
  }

  function createLocalShowEngine(role, { onState, onSound, onConnectionChange }) {
    const channel = new BroadcastChannel(CHANNEL_NAME);
    const clientId = uid();
    const activeDisplays = new Map();
    let state = loadState();
    let countdownTimer = null;

    function getActiveDeck() {
      if (state.activeFolder === 'ALL') return state.pictures;
      return state.pictures.filter((p) => p.folder === state.activeFolder);
    }

    function getCurrentPicture() {
      if (!state.currentPictureId) return null;
      return state.pictures.find((p) => p.id === state.currentPictureId) || null;
    }

    function advancePicture() {
      const deck = getActiveDeck();
      if (deck.length === 0) return null;
      if (!state.currentPictureId) {
        const first = deck.find((p) => !p.shown) || deck[0];
        if (first) {
          first.shown = true;
          state.currentPictureId = first.id;
          return first;
        }
        return null;
      }
      const unshown = deck.filter((p) => !p.shown && p.id !== state.currentPictureId);
      if (unshown.length > 0) {
        unshown[0].shown = true;
        state.currentPictureId = unshown[0].id;
        return unshown[0];
      }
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

    function setVisualCue(type, label, participantId = null) {
      state.visualCue = { type, label, participantId, timestamp: Date.now() };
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
      if (state.turnHistory.length > 500) state.turnHistory.length = 500;
    }

    function getPublicState() {
      const now = Date.now();
      activeDisplays.forEach((ts, id) => {
        if (now - ts > 6000) activeDisplays.delete(id);
      });
      const deck = getActiveDeck();
      const shownCount = deck.filter((p) => p.shown).length;
      const folders = Array.from(new Set(state.pictures.map((p) => p.folder))).sort();
      return {
        ...state,
        serverTime: now,
        folders,
        currentPicture: getCurrentPicture(),
        deckTotal: deck.length,
        deckShown: shownCount,
        clients: { admins: 1, displays: activeDisplays.size }
      };
    }

    function emitState() {
      persistState(state);
      const pub = getPublicState();
      onState(pub, 0);
      channel.postMessage({ type: 'STATE_SYNC', state: pub });
    }

    function emitSound(soundId, extra = {}) {
      if (!state.soundEnabled && !extra.force) return;
      const msg = {
        type: 'PLAY_SOUND',
        soundId,
        loud: extra.loud ?? state.loudMode,
        volume: state.masterVolume,
        target: state.audioTarget,
        timestamp: Date.now()
      };
      if (state.audioTarget === 'both' || state.audioTarget === role) {
        if (onSound) onSound(msg);
      }
      channel.postMessage(msg);
    }

    function handleAction(action, payload = {}) {
      state = loadState();
      switch (action) {
        case 'START_OR_SWITCH': {
          if (!state.activeParticipant) {
            if (!state.currentPictureId) advancePicture();
            state.activeParticipant = 1;
            state.isRunning = true;
            state.lastTickAnchor = Date.now();
            state.participants[1].currentTurnMs = 0;
            state.participants[1].status = 'running';
            state.participants[2].status = 'ready';
            emitSound('switch');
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
            advancePicture();
            const nextId = prevId === 1 ? 2 : 1;
            const nextP = state.participants[nextId];
            nextP.currentTurnMs = 0;
            nextP.status = 'running';
            state.activeParticipant = nextId;
            state.isRunning = true;
            state.lastTickAnchor = Date.now();
            emitSound('switch');
          }
          break;
        }
        case 'PASS': {
          if (!state.activeParticipant) {
            state.activeParticipant = 1;
            state.isRunning = true;
            state.lastTickAnchor = Date.now();
            state.participants[1].currentTurnMs = 0;
            state.participants[1].status = 'running';
            emitSound('pass');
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
              message: `${prevP.name} passed (image kept)`
            };
            addHistory('Pass', prevId, prevP.lastTurnMs, prevP.stoppedAtMs);
            const nextId = prevId === 1 ? 2 : 1;
            const nextP = state.participants[nextId];
            nextP.currentTurnMs = 0;
            nextP.status = 'running';
            state.activeParticipant = nextId;
            state.isRunning = true;
            state.lastTickAnchor = Date.now();
            setVisualCue('pass', `PASSED TO ${nextP.name}`, nextId);
            emitSound('pass');
          }
          break;
        }
        case 'NEXT_IMAGE': {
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
          if (pic) setVisualCue('next', `NEXT: ${pic.name}`, state.activeParticipant);
          emitSound('tick');
          break;
        }
        case 'SELECT_IMAGE': {
          const target = state.pictures.find((p) => p.id === payload.pictureId);
          if (target) {
            target.shown = true;
            state.currentPictureId = target.id;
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
          state.pictures.forEach((p) => { p.shown = false; });
          state.currentPictureId = null;
          state.visualCue = null;
          break;
        }
        case 'RESET_DECK': {
          getActiveDeck().forEach((p) => { p.shown = false; });
          state.currentPictureId = null;
          break;
        }
        case 'SHUFFLE_DECK': {
          for (let i = state.pictures.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [state.pictures[i], state.pictures[j]] = [state.pictures[j], state.pictures[i]];
          }
          break;
        }
        case 'SET_ACTIVE_FOLDER': {
          state.activeFolder = payload.folder || 'ALL';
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
          toRemove.forEach((p) => deleteImageFromDB(p.id));
          state.pictures = state.pictures.filter((p) => p.folder !== folder);
          if (state.activeFolder === folder) state.activeFolder = 'ALL';
          if (!state.pictures.some((p) => p.id === state.currentPictureId)) state.currentPictureId = null;
          break;
        }
        case 'CLEAR_PICTURES': {
          clearImagesDB();
          state.pictures = [];
          state.currentPictureId = null;
          state.activeFolder = 'ALL';
          break;
        }
        case 'SET_MODE': {
          if (payload.mode === 'stopwatch' || payload.mode === 'countdown') state.mode = payload.mode;
          break;
        }
        case 'SET_COUNTDOWN_DURATION': {
          const ms = Number(payload.durationMs);
          if (Number.isFinite(ms) && ms >= 1000 && ms <= 3600000) state.countdownDurationMs = Math.round(ms);
          break;
        }
        case 'UPDATE_PARTICIPANT': {
          const id = Number(payload.id);
          if (id !== 1 && id !== 2) break;
          const p = state.participants[id];
          if (typeof payload.name === 'string') p.name = payload.name.trim() || `Participant ${id}`;
          if (typeof payload.scoreDelta === 'number') p.score = Math.max(0, p.score + payload.scoreDelta);
          if (typeof payload.score === 'number') p.score = Math.max(0, Math.round(payload.score));
          break;
        }
        case 'MARK_CORRECT': {
          const id = Number(payload.participantId || state.activeParticipant || 1);
          const p = state.participants[id];
          if (!p) break;
          const pts = Number(payload.points ?? state.pointsPerCorrect) || 1;
          p.score += pts;
          setVisualCue('correct', `CORRECT! +${pts} (${p.name})`, id);
          emitSound(payload.loud ? 'correct_loud' : 'correct', { loud: !!payload.loud });
          addHistory(`Correct (+${pts})`, id, p.currentTurnMs, p.totalElapsedMs);
          break;
        }
        case 'MARK_WRONG': {
          const id = Number(payload.participantId || state.activeParticipant || 1);
          const p = state.participants[id];
          if (!p) break;
          setVisualCue('wrong', `WRONG! (${p.name})`, id);
          emitSound(payload.loud ? 'wrong_loud' : 'wrong', { loud: !!payload.loud });
          addHistory('Wrong', id, p.currentTurnMs, p.totalElapsedMs);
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
          emitSound(soundId, { loud: !!payload.loud, force: true });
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
      }
      emitState();
    }

    async function uploadLocalFiles(files) {
      state = loadState();
      for (const file of files) {
        const rel = file.webkitRelativePath || file.name;
        const parts = rel.split('/').filter(Boolean);
        const folder = parts.length >= 2 ? parts.slice(0, -1).join(' / ') : 'General';
        const id = uid();
        await saveImageToDB(id, file);
        state.pictures.push({
          id,
          name: parts[parts.length - 1] || file.name,
          url: `idb://${id}`,
          folder,
          shown: false
        });
      }
      state.pictures.sort((a, b) => {
        if (a.folder !== b.folder) return a.folder.localeCompare(b.folder);
        return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
      });
      if (!state.currentPictureId && state.pictures.length > 0) {
        const deck = getActiveDeck();
        if (deck.length > 0) state.currentPictureId = deck[0].id;
      }
      emitState();
    }

    channel.onmessage = (event) => {
      const msg = event.data;
      if (!msg) return;
      if (msg.type === 'STATE_SYNC' && msg.state) {
        state = msg.state;
        onState(msg.state, 0);
      } else if (msg.type === 'PLAY_SOUND') {
        if (msg.target === 'both' || msg.target === role) {
          if (onSound) onSound(msg);
        }
      } else if (msg.type === 'DISPLAY_PING' && role === 'admin') {
        activeDisplays.set(msg.clientId, Date.now());
        const pub = getPublicState();
        onState(pub, 0);
        channel.postMessage({ type: 'STATE_SYNC', state: pub });
      } else if (msg.type === 'REQUEST_STATE' && role === 'admin') {
        channel.postMessage({ type: 'STATE_SYNC', state: getPublicState() });
      }
    };

    if (role === 'display') {
      channel.postMessage({ type: 'DISPLAY_PING', clientId });
      channel.postMessage({ type: 'REQUEST_STATE' });
      setInterval(() => {
        channel.postMessage({ type: 'DISPLAY_PING', clientId });
      }, 2500);
    } else {
      countdownTimer = setInterval(() => {
        if (!state.isRunning || state.mode !== 'countdown' || !state.activeParticipant || !state.lastTickAnchor) return;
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
          emitSound('timeup', { loud: true });
          emitState();
        }
      }, 100);
    }

    if (onConnectionChange) onConnectionChange(true);
    if (role === 'admin') {
      channel.postMessage({ type: 'STATE_SYNC', state: getPublicState() });
    }
    onState(getPublicState(), 0);

    return {
      sendAction: handleAction,
      uploadFiles: uploadLocalFiles,
      destroy() {
        clearInterval(countdownTimer);
        channel.close();
      }
    };
  }

  window.ShowLocalEngine = {
    createLocalShowEngine,
    getImageUrlFromDB
  };
})();
