// Shared pure state + action logic used by both the local and cloud engines.

(() => {
  function uid() {
    return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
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
      pointsPerCorrect: 5,
      scoringVersion: 2,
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
      passStreak: 0,
      scoreHistory: [],
      turnHistory: [],
      turnCounter: 0,
      visualCue: null
    };
  }

  function normalizeState(saved) {
    const base = createInitialState();
    if (!saved || typeof saved !== 'object') return base;
    const merged = { ...base, ...saved };
    if (saved.scoringVersion !== 2 && saved.pointsPerCorrect === 1) {
      merged.pointsPerCorrect = 5;
    }
    merged.scoringVersion = 2;
    merged.participants = {
      1: { ...base.participants[1], ...(saved.participants && saved.participants[1]) },
      2: { ...base.participants[2], ...(saved.participants && saved.participants[2]) }
    };
    merged.participants[1].id = 1;
    merged.participants[2].id = 2;
    merged.lastRecorded = { ...base.lastRecorded, ...(saved.lastRecorded || {}) };
    if (!Array.isArray(merged.pictures)) merged.pictures = [];
    if (!Array.isArray(merged.turnHistory)) merged.turnHistory = [];
    if (!Array.isArray(merged.scoreHistory)) merged.scoreHistory = [];
    if (merged.scoreHistory.length > 100) {
      merged.scoreHistory = merged.scoreHistory.slice(-100);
    }
    delete merged.serverTime;
    delete merged.folders;
    delete merged.currentPicture;
    delete merged.deckTotal;
    delete merged.deckShown;
    delete merged.clients;
    return merged;
  }

  function getActiveDeck(state) {
    if (state.activeFolder === 'ALL') return state.pictures;
    return state.pictures.filter((p) => p.folder === state.activeFolder);
  }

  function getCurrentPicture(state) {
    if (!state.currentPictureId) return null;
    return state.pictures.find((p) => p.id === state.currentPictureId) || null;
  }

  function getNextUnshownPicture(state) {
    const deck = getActiveDeck(state);
    if (deck.length === 0) return null;
    const unshown = deck.filter((p) => !p.shown && p.id !== state.currentPictureId);
    return unshown.length > 0 ? unshown[0] : null;
  }

  function advancePicture(state) {
    state.passStreak = 0;
    const deck = getActiveDeck(state);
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

    const next = getNextUnshownPicture(state);
    if (next) {
      next.shown = true;
      state.currentPictureId = next.id;
      return next;
    }
    return getCurrentPicture(state);
  }

  function classifyFile(file) {
    const rel = file.webkitRelativePath || file.name || 'image';
    const parts = rel.split('/').filter(Boolean);
    const folder = parts.length >= 2 ? parts.slice(0, -1).join(' / ') : 'General';
    const name = parts[parts.length - 1] || file.name || 'image';
    return { folder, name };
  }

  function sortPictures(pictures) {
    pictures.sort((a, b) => {
      if (a.folder !== b.folder) return a.folder.localeCompare(b.folder);
      return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
    });
  }

  function commitElapsed(state, now = Date.now()) {
    if (!state.isRunning || !state.activeParticipant || !state.lastTickAnchor) return;
    const delta = Math.max(0, now - state.lastTickAnchor);
    const p = state.participants[state.activeParticipant];
    p.totalElapsedMs += delta;
    p.currentTurnMs += delta;
    state.lastTickAnchor = now;
  }

  function setVisualCue(state, type, label, participantId = null) {
    state.visualCue = { type, label, participantId, timestamp: Date.now() };
  }

  function pushScoreSnapshot(state) {
    if (!Array.isArray(state.scoreHistory)) state.scoreHistory = [];
    state.scoreHistory.push({
      p1: state.participants[1].score,
      p2: state.participants[2].score
    });
    if (state.scoreHistory.length > 100) state.scoreHistory.shift();
  }

  function addHistory(state, action, participantId, turnMs, stoppedAtMs) {
    state.turnCounter += 1;
    const p = state.participants[participantId];
    const pic = getCurrentPicture(state);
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

  function getPublicState(state, extra = {}) {
    const deck = getActiveDeck(state);
    const shownCount = deck.filter((p) => p.shown).length;
    return {
      ...state,
      serverTime: Date.now(),
      folders: Array.from(new Set(state.pictures.map((p) => p.folder))).sort(),
      currentPicture: getCurrentPicture(state),
      deckTotal: deck.length,
      deckShown: shownCount,
      ...extra
    };
  }

  function applyAction(state, action, payload = {}, now = Date.now()) {
    const sounds = [];

    switch (action) {
      case 'START_OR_SWITCH': {
        if (!state.activeParticipant) {
          if (!state.currentPictureId) advancePicture(state);
          state.activeParticipant = 1;
          state.isRunning = true;
          state.lastTickAnchor = now;
          state.participants[1].currentTurnMs = 0;
          state.participants[1].status = 'running';
          state.participants[2].status = 'ready';
          sounds.push({ soundId: 'switch' });
        } else {
          commitElapsed(state, now);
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
          addHistory(state, 'Switch', prevId, prevP.lastTurnMs, prevP.stoppedAtMs);
          advancePicture(state);
          const nextId = prevId === 1 ? 2 : 1;
          const nextP = state.participants[nextId];
          nextP.currentTurnMs = 0;
          nextP.status = 'running';
          state.activeParticipant = nextId;
          state.isRunning = true;
          state.lastTickAnchor = now;
          sounds.push({ soundId: 'switch' });
        }
        break;
      }
      case 'START_PARTICIPANT': {
        const id = Number(payload.participantId);
        if (id !== 1 && id !== 2) break;
        const p = state.participants[id];
        if (state.activeParticipant === id && state.isRunning) break;

        if (!state.currentPictureId) {
          advancePicture(state);
        }

        const prevId = state.activeParticipant;
        if (prevId && prevId !== id) {
          commitElapsed(state, now);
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
          addHistory(state, 'Switch', prevId, prevP.lastTurnMs, prevP.stoppedAtMs);
        }

        if (!(prevId === id && p.status === 'paused')) {
          p.currentTurnMs = 0;
        }
        p.status = 'running';
        state.activeParticipant = id;
        state.isRunning = true;
        state.lastTickAnchor = now;
        state.passStreak = 0;
        setVisualCue(state, 'next', `${p.name} STARTED`, id);
        sounds.push({ soundId: 'switch' });
        break;
      }
      case 'PASS': {
        const passNumber = (state.passStreak || 0) + 1;
        const changesImage = passNumber >= 2;
        if (!state.activeParticipant) {
          state.passStreak = passNumber;
          state.activeParticipant = 1;
          state.isRunning = true;
          state.lastTickAnchor = now;
          state.participants[1].currentTurnMs = 0;
          state.participants[1].status = 'running';
          sounds.push({ soundId: 'pass' });
        } else {
          commitElapsed(state, now);
          const prevId = state.activeParticipant;
          const prevP = state.participants[prevId];
          prevP.lastTurnMs = prevP.currentTurnMs;
          prevP.stoppedAtMs = prevP.totalElapsedMs;
          prevP.status = 'stopped';
          const nextId = prevId === 1 ? 2 : 1;
          const nextP = state.participants[nextId];

          let newPic = null;
          if (changesImage) {
            newPic = advancePicture(state);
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
          addHistory(state, 'Pass', prevId, prevP.lastTurnMs, prevP.stoppedAtMs);

          nextP.currentTurnMs = 0;
          nextP.status = 'running';
          state.activeParticipant = nextId;
          state.isRunning = true;
          state.lastTickAnchor = now;
          setVisualCue(
            state,
            'pass',
            changesImage
              ? `PASSED TO ${nextP.name}${newPic ? ` · NEW IMAGE: ${newPic.name}` : ''}`
              : `PASSED TO ${nextP.name}`,
            nextId
          );
          sounds.push({ soundId: 'pass' });
        }
        break;
      }
      case 'NEXT_IMAGE': {
        const pic = advancePicture(state);
        if (state.activeParticipant) {
          const p = state.participants[state.activeParticipant];
          const liveTurn =
            state.isRunning && state.lastTickAnchor
              ? p.currentTurnMs + (now - state.lastTickAnchor)
              : p.currentTurnMs;
          const liveTotal =
            state.isRunning && state.lastTickAnchor
              ? p.totalElapsedMs + (now - state.lastTickAnchor)
              : p.totalElapsedMs;
          addHistory(state, 'Next Picture', p.id, liveTurn, liveTotal);
        }
        if (pic) setVisualCue(state, 'next', `NEXT: ${pic.name}`, state.activeParticipant);
        sounds.push({ soundId: 'tick' });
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
          commitElapsed(state, now);
          state.isRunning = false;
          state.lastTickAnchor = null;
          p.status = 'paused';
          addHistory(state, 'Pause', p.id, p.currentTurnMs, p.totalElapsedMs);
        } else {
          state.isRunning = true;
          state.lastTickAnchor = now;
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
        state.pictures.forEach((p) => {
          p.shown = false;
        });
        state.currentPictureId = null;
        state.visualCue = null;
        state.passStreak = 0;
        break;
      }
      case 'RESET_SCORES': {
        if (state.participants[1].score !== 0 || state.participants[2].score !== 0) {
          pushScoreSnapshot(state);
        }
        for (const id of [1, 2]) {
          state.participants[id].score = 0;
        }
        state.visualCue = null;
        break;
      }
      case 'UNDO_SCORE': {
        if (!Array.isArray(state.scoreHistory) || state.scoreHistory.length === 0) break;
        const snapshot = state.scoreHistory.pop();
        state.participants[1].score = snapshot.p1;
        state.participants[2].score = snapshot.p2;
        setVisualCue(state, 'pass', `SCORES UNDONE · ${state.participants[1].score} - ${state.participants[2].score}`, null);
        break;
      }
      case 'RESET_DECK': {
        getActiveDeck(state).forEach((p) => {
          p.shown = false;
        });
        state.currentPictureId = null;
        state.passStreak = 0;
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
        state.passStreak = 0;
        const deck = getActiveDeck(state);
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
        state.pictures = state.pictures.filter((p) => p.folder !== folder);
        if (state.activeFolder === folder) state.activeFolder = 'ALL';
        if (!state.pictures.some((p) => p.id === state.currentPictureId)) state.currentPictureId = null;
        break;
      }
      case 'CLEAR_PICTURES': {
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
        const scoreDelta = typeof payload.scoreDelta === 'number' && payload.scoreDelta !== 0;
        const scoreSet = typeof payload.score === 'number';
        if (scoreDelta || scoreSet) pushScoreSnapshot(state);
        if (typeof payload.scoreDelta === 'number') p.score = Math.max(0, p.score + payload.scoreDelta);
        if (typeof payload.score === 'number') p.score = Math.max(0, Math.round(payload.score));
        break;
      }
      case 'MARK_CORRECT': {
        const id = Number(payload.participantId || state.activeParticipant || 1);
        const p = state.participants[id];
        if (!p) break;
        const pts = Number(payload.points ?? state.pointsPerCorrect) || 5;
        pushScoreSnapshot(state);
        p.score += pts;
        setVisualCue(state, 'correct', `CORRECT! +${pts} (${p.name})`, id);
        sounds.push({ soundId: payload.loud ? 'correct_loud' : 'correct', loud: !!payload.loud });
        addHistory(state, `Correct (+${pts})`, id, p.currentTurnMs, p.totalElapsedMs);
        break;
      }
      case 'MARK_WRONG': {
        const id = Number(payload.participantId || state.activeParticipant || 1);
        const p = state.participants[id];
        if (!p) break;
        if (state.activeParticipant) commitElapsed(state, now);
        setVisualCue(state, 'wrong', `WRONG! (${p.name})`, id);
        sounds.push({ soundId: payload.loud ? 'wrong_loud' : 'wrong', loud: !!payload.loud });
        addHistory(state, 'Wrong', id, p.currentTurnMs, p.totalElapsedMs);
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
          state.lastTickAnchor = now;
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
          setVisualCue(state, 'buzzer', payload.label || 'BUZZER!', state.activeParticipant);
        } else if (soundId.includes('correct')) {
          setVisualCue(state, 'correct', payload.label || 'CORRECT!', state.activeParticipant);
        } else if (soundId.includes('wrong')) {
          setVisualCue(state, 'wrong', payload.label || 'WRONG!', state.activeParticipant);
        }
        sounds.push({ soundId, loud: !!payload.loud, force: true });
        break;
      }
      case 'UPDATE_SETTINGS': {
        if (typeof payload.showTitle === 'string') state.showTitle = payload.showTitle;
        if (typeof payload.showSubtitle === 'string') state.showSubtitle = payload.showSubtitle;
        if (typeof payload.soundEnabled === 'boolean') state.soundEnabled = payload.soundEnabled;
        if (typeof payload.loudMode === 'boolean') state.loudMode = payload.loudMode;
        if (typeof payload.masterVolume === 'number') state.masterVolume = Math.max(0, Math.min(1, payload.masterVolume));
        if (['both', 'display', 'admin', 'scoreboard'].includes(payload.audioTarget)) state.audioTarget = payload.audioTarget;
        if (typeof payload.pointsPerCorrect === 'number') state.pointsPerCorrect = Math.max(1, Math.round(payload.pointsPerCorrect));
        if (typeof payload.showScoreboardOnDisplay === 'boolean') {
          state.showScoreboardOnDisplay = payload.showScoreboardOnDisplay;
        }
        break;
      }
    }

    return { sounds };
  }

  window.ShowCore = {
    uid,
    createDefaultParticipant,
    createInitialState,
    normalizeState,
    getActiveDeck,
    getCurrentPicture,
    advancePicture,
    classifyFile,
    sortPictures,
    commitElapsed,
    setVisualCue,
    addHistory,
    getPublicState,
    applyAction
  };
})();
