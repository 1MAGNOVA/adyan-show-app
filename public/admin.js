(() => {
  const {
    formatTime,
    createShowSocket,
    computeParticipantLiveTimes,
    exportHistoryCSV,
    exportHistoryPDF
  } = window.ShowShared;

  let currentState = null;
  let clockOffset = 0;
  let renderedPicUrl = null;
  let historyExpanded = false;

  const els = {
    admTitle: document.getElementById('admTitle'),
    admSubtitle: document.getElementById('admSubtitle'),
    openDisplayBtn: document.getElementById('openDisplayBtn'),
    qrDisplay: document.getElementById('qrDisplay'),
    displayLinkInput: document.getElementById('displayLinkInput'),
    copyDisplayLinkBtn: document.getElementById('copyDisplayLinkBtn'),
    folderInput: document.getElementById('folderInput'),
    fileInput: document.getElementById('fileInput'),
    chooseFolderBtn: document.getElementById('chooseFolderBtn'),
    modeStopwatchBtn: document.getElementById('modeStopwatchBtn'),
    modeCountdownBtn: document.getElementById('modeCountdownBtn'),
    countdownConfig: document.getElementById('countdownConfig'),
    countdownSecInput: document.getElementById('countdownSecInput'),
    soundToggleBtn: document.getElementById('soundToggleBtn'),
    loudToggleBtn: document.getElementById('loudToggleBtn'),
    admConnDot: document.getElementById('admConnDot'),
    admDisplayCount: document.getElementById('admDisplayCount'),

    admLastAccent: document.getElementById('admLastAccent'),
    admLastMsg: document.getElementById('admLastMsg'),
    admLastTurn: document.getElementById('admLastTurn'),
    admLastStopped: document.getElementById('admLastStopped'),

    dropZone: document.getElementById('dropZone'),
    admPicDot: document.getElementById('admPicDot'),
    admPicLabel: document.getElementById('admPicLabel'),
    admPicCounter: document.getElementById('admPicCounter'),
    admPicStage: document.getElementById('admPicStage'),

    admP1Name: document.getElementById('admP1Name'),
    admP1ScoreBadge: document.getElementById('admP1ScoreBadge'),
    admP1Last: document.getElementById('admP1Last'),
    admP1Stop: document.getElementById('admP1Stop'),
    admP1Dial: document.getElementById('admP1Dial'),
    admP1Status: document.getElementById('admP1Status'),
    admP1Main: document.getElementById('admP1Main'),
    admP1Turn: document.getElementById('admP1Turn'),

    admP2Name: document.getElementById('admP2Name'),
    admP2ScoreBadge: document.getElementById('admP2ScoreBadge'),
    admP2Last: document.getElementById('admP2Last'),
    admP2Stop: document.getElementById('admP2Stop'),
    admP2Dial: document.getElementById('admP2Dial'),
    admP2Status: document.getElementById('admP2Status'),
    admP2Main: document.getElementById('admP2Main'),
    admP2Turn: document.getElementById('admP2Turn'),
    startP2TimerBtn: document.getElementById('startP2TimerBtn'),
    startP2TimerBtnLabel: document.getElementById('startP2TimerBtnLabel'),

    switchBtn: document.getElementById('switchBtn'),
    switchBtnLabel: document.getElementById('switchBtnLabel'),
    startP2Btn: document.getElementById('startP2Btn'),
    startP2BtnLabel: document.getElementById('startP2BtnLabel'),
    passBtn: document.getElementById('passBtn'),
    nextBtn: document.getElementById('nextBtn'),
    pauseBtn: document.getElementById('pauseBtn'),
    pauseBtnLabel: document.getElementById('pauseBtnLabel'),
    resetTimersBtn: document.getElementById('resetTimersBtn'),

    toggleHistoryBtn: document.getElementById('toggleHistoryBtn'),
    historyCount: document.getElementById('historyCount'),
    historyWrap: document.getElementById('historyWrap'),
    historyBody: document.getElementById('historyBody'),
    exportCsvBtn: document.getElementById('exportCsvBtn'),
    exportPdfBtn: document.getElementById('exportPdfBtn'),

    p1NameInput: document.getElementById('p1NameInput'),
    p2NameInput: document.getElementById('p2NameInput'),
    p1ScoreAdmin: document.getElementById('p1ScoreAdmin'),
    p2ScoreAdmin: document.getElementById('p2ScoreAdmin'),
    p1CorrectBtn: document.getElementById('p1CorrectBtn'),
    p1WrongBtn: document.getElementById('p1WrongBtn'),
    p2CorrectBtn: document.getElementById('p2CorrectBtn'),
    p2WrongBtn: document.getElementById('p2WrongBtn'),

    audioTargetSelect: document.getElementById('audioTargetSelect'),
    volumeSlider: document.getElementById('volumeSlider'),
    volumeLabel: document.getElementById('volumeLabel'),

    folderPills: document.getElementById('folderPills'),
    thumbGrid: document.getElementById('thumbGrid'),
    shuffleDeckBtn: document.getElementById('shuffleDeckBtn'),
    resetDeckBtn: document.getElementById('resetDeckBtn'),
    clearPicsBtn: document.getElementById('clearPicsBtn'),

    showTitleInput: document.getElementById('showTitleInput'),
    showSubtitleInput: document.getElementById('showSubtitleInput'),
    pointsPerCorrectInput: document.getElementById('pointsPerCorrectInput'),
    undoScoreBtn: document.getElementById('undoScoreBtn'),
    resetScoresBtn: document.getElementById('resetScoresBtn'),
    resetAllBtn: document.getElementById('resetAllBtn')
  };

  const socket = createShowSocket('admin', {
    onConnectionChange(online) {
      els.admConnDot.className = `conn-dot ${online ? '' : 'offline'}`;
      if (!online) els.admDisplayCount.textContent = 'Reconnecting...';
    },
    onState(state, offset) {
      currentState = state;
      clockOffset = offset;
      renderState(state);
    },
    onSound(msg) {
      window.showAudio.play(msg.soundId, { volume: msg.volume, loud: msg.loud });
    }
  });

  // Show setup notice if cloud sync is not configured
  const cloudReady = !!(window.ShowCloudEngine && window.ShowCloudEngine.isConfigured());
  if (!cloudReady) {
    const notice = document.createElement('div');
    notice.className = 'cloud-notice';
    notice.innerHTML =
      '⚠️ <strong>Local-only mode:</strong> cross-device sync, QR links, and shared image uploads need Supabase. ' +
      'Paste your Project URL + anon key into <code>public/config.js</code> and run <code>supabase-setup.sql</code> in Supabase. ' +
      'It will still work for two windows in this same browser.';
    const layout = document.querySelector('.admin-layout');
    if (layout) layout.parentNode.insertBefore(notice, layout);
  }

  // Open Forward-Facing Display
  els.openDisplayBtn.addEventListener('click', () => {
    window.open('/display', 'AdyanStageDisplay', 'width=1280,height=820');
  });

  // Share links + QR codes
  const displayLink = `${window.location.origin}/display`;
  els.displayLinkInput.value = displayLink;

  function renderQr(target, text) {
    if (!target || !text || typeof window.qrcode !== 'function') return;
    try {
      const qr = window.qrcode(0, 'M');
      qr.addData(text);
      qr.make();
      target.innerHTML = qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
    } catch (err) {
      console.warn('QR render failed', err);
    }
  }

  renderQr(els.qrDisplay, displayLink);

  async function copyLink(btn, text) {
    try {
      await navigator.clipboard.writeText(text);
    } catch (_e) {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); } catch (_e2) {}
      document.body.removeChild(ta);
    }
    const original = btn.textContent;
    btn.textContent = '✓ Copied!';
    setTimeout(() => { btn.textContent = original; }, 1400);
  }

  els.copyDisplayLinkBtn.addEventListener('click', () => copyLink(els.copyDisplayLinkBtn, displayLink));

  // Upload Files / Folders
  async function uploadFiles(fileList) {
    const files = Array.from(fileList).filter((f) => f.type.startsWith('image/'));
    if (files.length === 0) return;

    try {
      const data = await socket.uploadFiles(files);
      if (data && data.ok === false) {
        alert('Upload failed: ' + (data.error || 'Unknown error'));
      }
    } catch (err) {
      alert('Upload error: ' + err.message);
    }
  }

  els.folderInput.addEventListener('change', (e) => {
    uploadFiles(e.target.files);
    e.target.value = '';
  });

  els.fileInput.addEventListener('change', (e) => {
    uploadFiles(e.target.files);
    e.target.value = '';
  });

  els.chooseFolderBtn.addEventListener('click', () => {
    els.folderInput.click();
  });

  // Drag and drop on picture card
  els.dropZone.addEventListener('dragover', (e) => {
    e.preventDefault();
    els.dropZone.style.outline = '3px dashed #10b981';
  });
  els.dropZone.addEventListener('dragleave', () => {
    els.dropZone.style.outline = 'none';
  });
  els.dropZone.addEventListener('drop', (e) => {
    e.preventDefault();
    els.dropZone.style.outline = 'none';
    if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      uploadFiles(e.dataTransfer.files);
    }
  });

  // Mode & Timer Settings
  els.modeStopwatchBtn.addEventListener('click', () => {
    socket.sendAction('SET_MODE', { mode: 'stopwatch' });
  });
  els.modeCountdownBtn.addEventListener('click', () => {
    socket.sendAction('SET_MODE', { mode: 'countdown' });
  });
  els.countdownSecInput.addEventListener('change', () => {
    const sec = Math.max(1, Number(els.countdownSecInput.value) || 30);
    socket.sendAction('SET_COUNTDOWN_DURATION', { durationMs: sec * 1000 });
  });

  els.soundToggleBtn.addEventListener('click', () => {
    if (!currentState) return;
    socket.sendAction('UPDATE_SETTINGS', { soundEnabled: !currentState.soundEnabled });
  });

  els.loudToggleBtn.addEventListener('click', () => {
    if (!currentState) return;
    socket.sendAction('UPDATE_SETTINGS', { loudMode: !currentState.loudMode });
  });

  // Primary Action Buttons
  els.switchBtn.addEventListener('click', () => socket.sendAction('START_OR_SWITCH'));
  els.startP2Btn.addEventListener('click', () => socket.sendAction('START_PARTICIPANT', { participantId: 2 }));
  els.startP2TimerBtn.addEventListener('click', () => socket.sendAction('START_PARTICIPANT', { participantId: 2 }));
  els.passBtn.addEventListener('click', () => socket.sendAction('PASS'));
  els.nextBtn.addEventListener('click', () => socket.sendAction('NEXT_IMAGE'));
  els.pauseBtn.addEventListener('click', () => socket.sendAction('PAUSE_RESUME'));
  els.resetTimersBtn.addEventListener('click', () => socket.sendAction('RESET_TIMERS'));

  // Keyboard shortcuts on Admin side
  document.addEventListener('keydown', (e) => {
    const tag = (e.target && e.target.tagName) || '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
      if (e.key === 'Enter') {
        e.target.blur();
      }
      return;
    }

    if (e.code === 'Space' || e.key === 'Enter') {
      e.preventDefault();
      socket.sendAction('START_OR_SWITCH');
    } else if (e.key === 'p' || e.key === 'P') {
      e.preventDefault();
      socket.sendAction('PAUSE_RESUME');
    } else if (e.key === 'r' || e.key === 'R') {
      e.preventDefault();
      socket.sendAction('RESET_TIMERS');
    } else if (e.key === '1') {
      socket.sendAction('TRIGGER_SOUND', { soundId: 'correct', label: 'CORRECT!' });
    } else if (e.key === '2') {
      socket.sendAction('TRIGGER_SOUND', { soundId: 'correct_loud', loud: true, label: 'CORRECT!!' });
    } else if (e.key === '3') {
      socket.sendAction('TRIGGER_SOUND', { soundId: 'wrong', label: 'WRONG!' });
    } else if (e.key === '4') {
      socket.sendAction('TRIGGER_SOUND', { soundId: 'wrong_loud', loud: true, label: 'WRONG!!' });
    } else if (e.key === '5') {
      socket.sendAction('TRIGGER_SOUND', { soundId: 'buzzer', label: 'BUZZER!' });
    } else if (e.key === '6') {
      socket.sendAction('TRIGGER_SOUND', { soundId: 'buzzer_loud', loud: true, label: 'MEGA BUZZER!' });
    } else if (e.key === '7') {
      socket.sendAction('TRIGGER_SOUND', { soundId: 'horn', loud: true, label: 'AIRHORN!' });
    } else if (e.key === '8') {
      socket.sendAction('TRIGGER_SOUND', { soundId: 'timeup', loud: true, label: "TIME'S UP!" });
    }
  });

  // Participant Name & Score Editors
  els.p1NameInput.addEventListener('change', () => {
    socket.sendAction('UPDATE_PARTICIPANT', { id: 1, name: els.p1NameInput.value });
  });
  els.p2NameInput.addEventListener('change', () => {
    socket.sendAction('UPDATE_PARTICIPANT', { id: 2, name: els.p2NameInput.value });
  });

  document.querySelectorAll('[data-score-p]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = Number(btn.dataset.scoreP);
      const delta = Number(btn.dataset.delta);
      socket.sendAction('UPDATE_PARTICIPANT', { id, scoreDelta: delta });
    });
  });

  els.p1CorrectBtn.addEventListener('click', () => {
    socket.sendAction('MARK_CORRECT', { participantId: 1, loud: currentState?.loudMode });
  });
  els.p1WrongBtn.addEventListener('click', () => {
    socket.sendAction('MARK_WRONG', { participantId: 1, loud: currentState?.loudMode });
  });
  els.p2CorrectBtn.addEventListener('click', () => {
    socket.sendAction('MARK_CORRECT', { participantId: 2, loud: currentState?.loudMode });
  });
  els.p2WrongBtn.addEventListener('click', () => {
    socket.sendAction('MARK_WRONG', { participantId: 2, loud: currentState?.loudMode });
  });

  // Soundboard buttons
  document.querySelectorAll('[data-sound]').forEach((btn) => {
    btn.addEventListener('click', () => {
      socket.sendAction('TRIGGER_SOUND', {
        soundId: btn.dataset.sound,
        loud: btn.dataset.loud === '1' || !!currentState?.loudMode,
        label: btn.dataset.label
      });
    });
  });

  els.audioTargetSelect.addEventListener('change', () => {
    socket.sendAction('UPDATE_SETTINGS', { audioTarget: els.audioTargetSelect.value });
  });

  els.volumeSlider.addEventListener('input', () => {
    const vol = Number(els.volumeSlider.value) / 100;
    els.volumeLabel.textContent = `${els.volumeSlider.value}%`;
    socket.sendAction('UPDATE_SETTINGS', { masterVolume: vol });
  });

  // Folder & Deck controls
  els.shuffleDeckBtn.addEventListener('click', () => socket.sendAction('SHUFFLE_DECK'));
  els.resetDeckBtn.addEventListener('click', () => socket.sendAction('RESET_DECK'));
  els.clearPicsBtn.addEventListener('click', () => {
    if (confirm('Clear all uploaded pictures?')) {
      socket.sendAction('CLEAR_PICTURES');
    }
  });

  // Show Settings
  els.showTitleInput.addEventListener('change', () => {
    socket.sendAction('UPDATE_SETTINGS', { showTitle: els.showTitleInput.value });
  });
  els.showSubtitleInput.addEventListener('change', () => {
    socket.sendAction('UPDATE_SETTINGS', { showSubtitle: els.showSubtitleInput.value });
  });
  els.pointsPerCorrectInput.addEventListener('change', () => {
    socket.sendAction('UPDATE_SETTINGS', { pointsPerCorrect: Number(els.pointsPerCorrectInput.value) || 5 });
  });
  els.undoScoreBtn.addEventListener('click', () => {
    socket.sendAction('UNDO_SCORE');
  });
  els.resetScoresBtn.addEventListener('click', () => {
    if (confirm('Reset both scores to 0?')) {
      socket.sendAction('RESET_SCORES');
    }
  });
  els.resetAllBtn.addEventListener('click', () => {
    if (confirm('Reset all timers, scores, turn history, and shown picture status?')) {
      socket.sendAction('RESET_ALL');
    }
  });

  // Turn History & Exports
  els.toggleHistoryBtn.addEventListener('click', () => {
    historyExpanded = !historyExpanded;
    els.historyWrap.style.display = historyExpanded ? 'block' : 'none';
  });
  els.exportCsvBtn.addEventListener('click', () => {
    if (currentState) exportHistoryCSV(currentState);
  });
  els.exportPdfBtn.addEventListener('click', () => {
    if (currentState) exportHistoryPDF(currentState);
  });

  function renderState(state) {
    els.admTitle.textContent = state.showTitle || 'ADYAN MYTC STOPWATCH';
    els.admSubtitle.innerHTML = `${state.showSubtitle || 'Dual turn timer'} · <span class="kbd-pill">Space</span> / <span class="kbd-pill">Enter</span> switches turn &amp; picture`;

    const dispCount = state.clients ? state.clients.displays : 0;
    const scoreCount = state.clients && state.clients.scoreboards ? state.clients.scoreboards : 0;
    els.admDisplayCount.textContent = `${dispCount} Display${dispCount === 1 ? '' : 's'} · ${scoreCount} Scoreboard${scoreCount === 1 ? '' : 's'}`;

    els.modeStopwatchBtn.classList.toggle('active', state.mode === 'stopwatch');
    els.modeCountdownBtn.classList.toggle('active', state.mode === 'countdown');
    els.countdownConfig.style.display = state.mode === 'countdown' ? 'inline-flex' : 'none';
    if (document.activeElement !== els.countdownSecInput) {
      els.countdownSecInput.value = Math.round(state.countdownDurationMs / 1000);
    }

    els.soundToggleBtn.textContent = state.soundEnabled ? '🔊 Sound: On' : '🔇 Sound: Off';
    els.loudToggleBtn.textContent = state.loudMode ? '📢 Loud: ON' : '📢 Loud: Off';
    els.loudToggleBtn.classList.toggle('amber-outline', state.loudMode);

    // Sync inputs only if not currently focused
    if (document.activeElement !== els.showTitleInput) els.showTitleInput.value = state.showTitle;
    if (document.activeElement !== els.showSubtitleInput) els.showSubtitleInput.value = state.showSubtitle;
    if (document.activeElement !== els.pointsPerCorrectInput) els.pointsPerCorrectInput.value = state.pointsPerCorrect;
    els.audioTargetSelect.value = state.audioTarget || 'both';
    const pct = Math.round((state.masterVolume ?? 0.9) * 100);
    els.volumeSlider.value = pct;
    els.volumeLabel.textContent = `${pct}%`;

    // Last recorded
    const lr = state.lastRecorded || {};
    els.admLastMsg.textContent = lr.message || 'Waiting for first turn stop...';
    els.admLastAccent.className = `last-recorded-accent ${lr.participantId === 2 ? 'p2' : ''}`;
    els.admLastTurn.textContent = formatTime(lr.lastTurnMs);
    els.admLastStopped.textContent = formatTime(lr.stoppedAtMs);

    // Picture display
    const pic = state.currentPicture;
    els.admPicCounter.textContent = `${state.deckShown} / ${state.deckTotal}`;
    if (pic) {
      els.admPicDot.className = 'status-dot green';
      els.admPicLabel.textContent = `${pic.folder} — ${pic.name}`;
      if (renderedPicUrl !== pic.url) {
        renderedPicUrl = pic.url;
        window.ShowShared.resolvePictureUrl(pic.url).then((resolved) => {
          if (renderedPicUrl === pic.url && resolved) {
            els.admPicStage.innerHTML = `<img src="${resolved}" alt="${pic.name}" />`;
          }
        });
      }
    } else {
      renderedPicUrl = null;
      els.admPicDot.className = 'status-dot';
      els.admPicLabel.textContent = 'No pictures uploaded yet';
      els.admPicStage.innerHTML = `
        <div class="picture-empty">
          <div class="picture-empty-icon">🖼️</div>
          <h3>Upload picture folders or drag &amp; drop them here</h3>
          <p>Press Space / Enter to switch turn &amp; picture, Pass to keep image, or Next to keep participant.</p>
          <button id="chooseFolderBtnInner" class="btn-primary-green" type="button">Choose Picture Folder</button>
        </div>
      `;
      const innerBtn = document.getElementById('chooseFolderBtnInner');
      if (innerBtn) innerBtn.addEventListener('click', () => els.folderInput.click());
    }

    // Participants
    const p1 = state.participants[1];
    const p2 = state.participants[2];

    els.admP1Name.textContent = p1.name;
    els.admP2Name.textContent = p2.name;
    els.admP1ScoreBadge.textContent = p1.score;
    els.admP2ScoreBadge.textContent = p2.score;
    els.p1ScoreAdmin.textContent = p1.score;
    els.p2ScoreAdmin.textContent = p2.score;
    const scoreUndoCount = Array.isArray(state.scoreHistory) ? state.scoreHistory.length : 0;
    els.undoScoreBtn.disabled = scoreUndoCount === 0;
    els.undoScoreBtn.title = scoreUndoCount
      ? `Undo the last score change (${scoreUndoCount} available)`
      : 'No score changes to undo';

    if (document.activeElement !== els.p1NameInput) els.p1NameInput.value = p1.name;
    if (document.activeElement !== els.p2NameInput) els.p2NameInput.value = p2.name;

    els.admP1Last.textContent = formatTime(p1.lastTurnMs);
    els.admP1Stop.textContent = formatTime(p1.stoppedAtMs);
    els.admP2Last.textContent = formatTime(p2.lastTurnMs);
    els.admP2Stop.textContent = formatTime(p2.stoppedAtMs);

    updateDial(1, p1, state);
    updateDial(2, p2, state);

    // Action button labels
    if (!state.activeParticipant) {
      els.switchBtnLabel.textContent = `Start ${p1.name}`;
    } else {
      const nextP = state.activeParticipant === 1 ? p2 : p1;
      els.switchBtnLabel.textContent = `Switch to ${nextP.name}`;
    }
    els.startP2BtnLabel.textContent =
      state.activeParticipant === 2 && state.isRunning
        ? `${p2.name} Running`
        : `Start ${p2.name}`;
    els.startP2TimerBtnLabel.textContent =
      state.activeParticipant === 2 && state.isRunning
        ? `${p2.name} Running`
        : `Start ${p2.name} Timer`;
    els.startP2TimerBtn.disabled = state.activeParticipant === 2 && state.isRunning;
    els.pauseBtnLabel.textContent = state.isRunning ? 'Pause' : (state.activeParticipant ? 'Resume' : 'Pause');

    // Folders & Thumbnails
    renderFoldersAndThumbs(state);

    // History
    els.historyCount.textContent = state.turnHistory.length;
    els.historyBody.innerHTML = state.turnHistory
      .slice(0, 80)
      .map(
        (h) => `
        <tr>
          <td class="mono">${h.turnNumber}</td>
          <td><strong>${h.action}</strong></td>
          <td>${h.participantName}</td>
          <td>${h.pictureName}</td>
          <td class="mono">${formatTime(h.turnMs)}</td>
          <td class="mono">${formatTime(h.stoppedAtMs)}</td>
          <td class="mono">${h.p1Score} - ${h.p2Score}</td>
        </tr>`
      )
      .join('');
  }

  function updateDial(id, p, state) {
    const dial = id === 1 ? els.admP1Dial : els.admP2Dial;
    const statusEl = id === 1 ? els.admP1Status : els.admP2Status;
    const isActive = state.activeParticipant === id && state.isRunning;

    dial.classList.toggle('active', isActive);
    dial.classList.toggle('timeup', p.status === 'timeup');

    let label = '● READY';
    if (p.status === 'running') label = '● RUNNING';
    else if (p.status === 'paused') label = '❚❚ PAUSED';
    else if (p.status === 'stopped') label = '■ STOPPED';
    else if (p.status === 'timeup') label = '⏰ TIME UP';

    statusEl.textContent = label;
    statusEl.className = `dial-status p${id} ${p.status === 'running' ? 'running' : ''}`;
  }

  function renderFoldersAndThumbs(state) {
    const folders = state.folders || [];
    const pillsHtml = [
      `<button class="folder-pill ${state.activeFolder === 'ALL' ? 'active' : ''}" data-folder="ALL">All (${state.pictures.length})</button>`,
      ...folders.map((f) => {
        const count = state.pictures.filter((p) => p.folder === f).length;
        return `<span class="folder-pill ${state.activeFolder === f ? 'active' : ''}" data-folder="${f}">
          📁 ${f} (${count})
          <button type="button" data-del-folder="${f}" title="Delete folder" style="border:none;background:transparent;color:inherit;cursor:pointer;font-weight:800;padding:0 2px;">×</button>
        </span>`;
      })
    ].join('');
    els.folderPills.innerHTML = pillsHtml;

    els.folderPills.querySelectorAll('[data-folder]').forEach((el) => {
      el.addEventListener('click', (e) => {
        if (e.target.dataset.delFolder) return;
        socket.sendAction('SET_ACTIVE_FOLDER', { folder: el.dataset.folder });
      });
    });

    els.folderPills.querySelectorAll('[data-del-folder]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const folder = btn.dataset.delFolder;
        if (confirm(`Delete folder "${folder}"?`)) {
          socket.sendAction('DELETE_FOLDER', { folder });
        }
      });
    });

    const visiblePics = state.activeFolder === 'ALL'
      ? state.pictures
      : state.pictures.filter((p) => p.folder === state.activeFolder);

    if (visiblePics.length === 0) {
      els.thumbGrid.innerHTML = `
        <div style="grid-column:1/-1; color:var(--text-muted-dark); font-size:12.5px; padding:12px 0; text-align:center;">
          No pictures in this folder. Use <strong>Upload Folder</strong> above.
        </div>`;
      return;
    }

    els.thumbGrid.innerHTML = visiblePics
      .map(
        (pic) => `
        <div class="thumb-item ${pic.id === state.currentPictureId ? 'current' : ''} ${pic.shown ? 'shown' : ''}" data-pic-id="${pic.id}" title="${pic.folder} / ${pic.name}">
          <img data-src-url="${pic.url}" alt="${pic.name}" loading="lazy" />
          <div class="thumb-label">${pic.name}</div>
        </div>`
      )
      .join('');

    els.thumbGrid.querySelectorAll('img[data-src-url]').forEach((img) => {
      window.ShowShared.resolvePictureUrl(img.dataset.srcUrl).then((resolved) => {
        if (resolved) img.src = resolved;
      });
    });

    els.thumbGrid.querySelectorAll('[data-pic-id]').forEach((el) => {
      el.addEventListener('click', () => {
        socket.sendAction('SELECT_IMAGE', { pictureId: el.dataset.picId });
      });
    });
  }

  function tickLoop() {
    if (currentState) {
      const t1 = computeParticipantLiveTimes(currentState, 1, clockOffset);
      const t2 = computeParticipantLiveTimes(currentState, 2, clockOffset);
      els.admP1Main.textContent = formatTime(t1.displayMs);
      els.admP1Turn.textContent = `Turn: ${formatTime(t1.turnMs)}`;
      els.admP2Main.textContent = formatTime(t2.displayMs);
      els.admP2Turn.textContent = `Turn: ${formatTime(t2.turnMs)}`;
    }
  }

  setInterval(tickLoop, 40);
  tickLoop();
})();
