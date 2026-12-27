// Client-side Show Engine for local / static (no-backend) deployments.
// Uses IndexedDB for picture storage + BroadcastChannel + localStorage for multi-window sync.

(() => {
  const DB_NAME = 'AdyanShowDB';
  const DB_VERSION = 1;
  const STORE_NAME = 'images';
  const STATE_KEY = 'adyan_show_state_v1';
  const CHANNEL_NAME = 'adyan_show_channel';

  const Core = window.ShowCore;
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

  function loadState() {
    try {
      const raw = localStorage.getItem(STATE_KEY);
      if (raw) return Core.normalizeState(JSON.parse(raw));
    } catch (_e) {}
    return Core.createInitialState();
  }

  function persistState(state) {
    try {
      localStorage.setItem(STATE_KEY, JSON.stringify(state));
    } catch (_e) {}
  }

  function createLocalShowEngine(role, { onState, onSound, onConnectionChange }) {
    const channel = new BroadcastChannel(CHANNEL_NAME);
    const clientId = Core.uid();
    const activeDisplays = new Map();
    let state = loadState();
    let countdownTimer = null;

    function getPublicState() {
      const now = Date.now();
      activeDisplays.forEach((ts, id) => {
        if (now - ts > 6000) activeDisplays.delete(id);
      });
      return Core.getPublicState(state, {
        clients: { admins: 1, displays: activeDisplays.size, scoreboards: 0 }
      });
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
      let removedPics = [];
      if (action === 'DELETE_FOLDER') {
        removedPics = state.pictures.filter((p) => p.folder === payload.folder);
      } else if (action === 'CLEAR_PICTURES') {
        removedPics = [...state.pictures];
      }

      const { sounds } = Core.applyAction(state, action, payload);
      sounds.forEach((s) => emitSound(s.soundId, s));

      if (action === 'DELETE_FOLDER') {
        removedPics.forEach((p) => deleteImageFromDB(p.id));
      } else if (action === 'CLEAR_PICTURES') {
        clearImagesDB();
      }

      emitState();
    }

    async function uploadLocalFiles(files) {
      for (const file of files) {
        const { folder, name } = Core.classifyFile(file);
        const id = Core.uid();
        await saveImageToDB(id, file);
        state.pictures.push({
          id,
          name,
          url: `idb://${id}`,
          folder,
          shown: false
        });
      }
      Core.sortPictures(state.pictures);
      if (!state.currentPictureId && state.pictures.length > 0) {
        const deck = Core.getActiveDeck(state);
        if (deck.length > 0) state.currentPictureId = deck[0].id;
      }
      emitState();
    }

    channel.onmessage = (event) => {
      const msg = event.data;
      if (!msg) return;
      if (msg.type === 'STATE_SYNC' && msg.state) {
        if (role === 'admin') state = Core.normalizeState(msg.state);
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

    if (role === 'display' || role === 'scores') {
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
          Core.commitElapsed(state);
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
          Core.addHistory(state, 'Time Up', p.id, p.lastTurnMs, p.stoppedAtMs);
          Core.setVisualCue(state, 'wrong', `TIME'S UP — ${p.name}`, p.id);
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
