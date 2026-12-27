(() => {
  const { formatTime, createShowSocket, computeParticipantLiveTimes } = window.ShowShared;

  let currentState = null;
  let clockOffset = 0;
  let lastCueTimestamp = 0;
  let cueTimer = null;

  const els = {
    title: document.getElementById('dispTitle'),
    subtitle: document.getElementById('dispSubtitle'),
    modeBadge: document.getElementById('dispModeBadge'),
    connDot: document.getElementById('dispConnDot'),
    connText: document.getElementById('dispConnText'),
    enableAudioBtn: document.getElementById('enableAudioBtn'),
    visualCue: document.getElementById('visualCue'),
    lastAccent: document.getElementById('lastAccent'),
    lastMsg: document.getElementById('lastMsg'),
    lastTurnVal: document.getElementById('lastTurnVal'),
    lastStoppedVal: document.getElementById('lastStoppedVal'),
    picStage: document.getElementById('picStage'),
    dispP1Name: document.getElementById('dispP1Name'),
    dispP2Name: document.getElementById('dispP2Name'),
    dispP1Dial: document.getElementById('dispP1Dial'),
    dispP2Dial: document.getElementById('dispP2Dial'),
    dispP1Status: document.getElementById('dispP1Status'),
    dispP2Status: document.getElementById('dispP2Status'),
    dispP1Main: document.getElementById('dispP1Main'),
    dispP1Turn: document.getElementById('dispP1Turn'),
    dispP2Main: document.getElementById('dispP2Main'),
    dispP2Turn: document.getElementById('dispP2Turn'),
    mgCard1: document.getElementById('mgCard1'),
    mgCard2: document.getElementById('mgCard2'),
    mgP1Name: document.getElementById('mgP1Name'),
    mgP2Name: document.getElementById('mgP2Name'),
    mgP1Score: document.getElementById('mgP1Score'),
    mgP2Score: document.getElementById('mgP2Score'),
    mgP1Status: document.getElementById('mgP1Status'),
    mgP2Status: document.getElementById('mgP2Status'),
    mgTimerLabel: document.getElementById('mgTimerLabel'),
    mgTimer: document.getElementById('mgTimer'),
    mgTimerStatus: document.getElementById('mgTimerStatus'),
    fullscreenBtn: document.getElementById('fullscreenBtn')
  };

  // Live scores QR (bottom-right corner)
  (function renderDisplayQr() {
    const target = document.getElementById('displayQr');
    if (!target || typeof window.qrcode !== 'function') return;
    try {
      const qr = window.qrcode(0, 'M');
      qr.addData(`${window.location.origin}/scores`);
      qr.make();
      target.innerHTML = qr.createSvgTag({ cellSize: 3, margin: 1, scalable: true });
    } catch (_e) {}
    const widget = document.querySelector('.display-qr-widget');
    if (widget) {
      widget.addEventListener('click', () => widget.classList.toggle('collapsed'));
    }
  })();

  els.enableAudioBtn.addEventListener('click', () => {
    window.showAudio.ensureContext();
    window.showAudio.play('tick', { volume: 0.4 });
    els.enableAudioBtn.textContent = '🔊 Stage Audio Active';
    setTimeout(() => {
      els.enableAudioBtn.style.display = 'none';
    }, 1200);
  });

  els.fullscreenBtn.addEventListener('click', () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen().catch(() => {});
    } else {
      document.exitFullscreen().catch(() => {});
    }
  });

  function showVisualCue(cue) {
    if (!cue || cue.timestamp === lastCueTimestamp) return;
    lastCueTimestamp = cue.timestamp;
    if (Date.now() - cue.timestamp > 4000) return;

    els.visualCue.className = `visual-cue-banner ${cue.type || 'next'}`;
    els.visualCue.textContent = cue.label || '';
    els.visualCue.style.display = 'block';
    clearTimeout(cueTimer);
    cueTimer = setTimeout(() => {
      els.visualCue.style.display = 'none';
    }, 2200);
  }

  let renderedPicUrl = null;

  function renderState(state) {
    els.title.textContent = state.showTitle || 'ADYAN MYTC STOPWATCH';
    els.subtitle.textContent = state.showSubtitle || 'Dual turn timer';
    els.modeBadge.textContent =
      state.mode === 'countdown'
        ? `Countdown (${Math.round(state.countdownDurationMs / 1000)}s)`
        : 'Mode: Stopwatch';

    // Last recorded
    const lr = state.lastRecorded || {};
    els.lastMsg.textContent = lr.message || 'Waiting for first turn stop...';
    els.lastAccent.className = `last-recorded-accent ${lr.participantId === 2 ? 'p2' : ''}`;
    els.lastTurnVal.textContent = formatTime(lr.lastTurnMs);
    els.lastStoppedVal.textContent = formatTime(lr.stoppedAtMs);

    // Picture display
    const pic = state.currentPicture;
    if (pic) {
      if (renderedPicUrl !== pic.url) {
        renderedPicUrl = pic.url;
        window.ShowShared.resolvePictureUrl(pic.url).then((resolved) => {
          if (renderedPicUrl === pic.url && resolved) {
            els.picStage.innerHTML = `<img src="${resolved}" alt="${pic.name}" />`;
          }
        });
      }
    } else {
      renderedPicUrl = null;
      els.picStage.innerHTML = `
        <div class="picture-empty">
          <div class="picture-empty-icon">🖼️</div>
          <h3>Waiting for pictures from Admin Dashboard</h3>
          <p>Pictures uploaded on the Admin Dashboard appear here instantaneously.</p>
        </div>
      `;
    }

    // Per-player timer circles beside names
    const p1 = state.participants[1];
    const p2 = state.participants[2];
    els.dispP1Name.textContent = p1.name;
    els.dispP2Name.textContent = p2.name;
    updatePlayerDial(1, p1, state);
    updatePlayerDial(2, p2, state);

    // Merged scores below the divider
    els.mgP1Name.textContent = p1.name;
    els.mgP2Name.textContent = p2.name;
    els.mgP1Score.textContent = p1.score;
    els.mgP2Score.textContent = p2.score;
    updateMergedStatus(1, p1, state);
    updateMergedStatus(2, p2, state);

    const activeId = state.activeParticipant || 1;
    const active = state.participants[activeId];
    els.mgTimerLabel.textContent = state.activeParticipant
      ? `${active.name} · LIVE TIMER`
      : 'LIVE TIMER';
    let timerStatus = '● READY';
    if (active.status === 'running') timerStatus = '● RUNNING';
    else if (active.status === 'paused') timerStatus = '❚❚ PAUSED';
    else if (active.status === 'stopped') timerStatus = '■ STOPPED';
    else if (active.status === 'timeup') timerStatus = '⏰ TIME UP';
    els.mgTimerStatus.textContent = timerStatus;
    els.mgTimerStatus.className = `merged-timer-status ${active.status === 'running' ? 'running' : ''} p${activeId}`;
    updateTimer();

    if (state.visualCue) {
      showVisualCue(state.visualCue);
    }
  }

  function updatePlayerDial(id, p, state) {
    const dial = id === 1 ? els.dispP1Dial : els.dispP2Dial;
    const statusEl = id === 1 ? els.dispP1Status : els.dispP2Status;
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

  function updateTimer() {
    if (!currentState) return;
    const id = currentState.activeParticipant || 1;
    const t = computeParticipantLiveTimes(currentState, id, clockOffset);
    els.mgTimer.textContent = formatTime(t.displayMs);
  }

  function tickLoop() {
    if (currentState) {
      const t1 = computeParticipantLiveTimes(currentState, 1, clockOffset);
      const t2 = computeParticipantLiveTimes(currentState, 2, clockOffset);
      els.dispP1Main.textContent = formatTime(t1.displayMs);
      els.dispP1Turn.textContent = `Turn: ${formatTime(t1.turnMs)}`;
      els.dispP2Main.textContent = formatTime(t2.displayMs);
      els.dispP2Turn.textContent = `Turn: ${formatTime(t2.turnMs)}`;
      updateTimer();
    }
  }

  function updateMergedStatus(id, p, state) {
    const card = id === 1 ? els.mgCard1 : els.mgCard2;
    const statusEl = id === 1 ? els.mgP1Status : els.mgP2Status;
    const isActive = state.activeParticipant === id && state.isRunning;
    card.classList.toggle('active', isActive);
    card.classList.toggle('timeup', p.status === 'timeup');
    let label = '● READY';
    if (p.status === 'running') label = '● RUNNING';
    else if (p.status === 'paused') label = '❚❚ PAUSED';
    else if (p.status === 'stopped') label = '■ STOPPED';
    else if (p.status === 'timeup') label = '⏰ TIME UP';
    statusEl.textContent = label;
    statusEl.className = `dial-status p${id} ${p.status === 'running' ? 'running' : ''}`;
  }

  createShowSocket('display', {
    onConnectionChange(online) {
      els.connDot.className = `conn-dot ${online ? '' : 'offline'}`;
      els.connText.textContent = online ? 'Live Sync Connected' : 'Reconnecting...';
    },
    onState(state, offset) {
      currentState = state;
      clockOffset = offset || 0;
      renderState(state);
    },
    onSound(msg) {
      window.showAudio.play(msg.soundId, { volume: msg.volume, loud: msg.loud });
    }
  });

  setInterval(tickLoop, 40);
  tickLoop();
})();
