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
    picDot: document.getElementById('picDot'),
    picLabel: document.getElementById('picLabel'),
    picCounter: document.getElementById('picCounter'),
    picStage: document.getElementById('picStage'),
    p1Name: document.getElementById('p1Name'),
    p1ScoreWrap: document.getElementById('p1ScoreWrap'),
    p1Score: document.getElementById('p1Score'),
    p1Last: document.getElementById('p1Last'),
    p1Stop: document.getElementById('p1Stop'),
    p1Dial: document.getElementById('p1Dial'),
    p1DialStatus: document.getElementById('p1DialStatus'),
    p1DialMain: document.getElementById('p1DialMain'),
    p1DialTurn: document.getElementById('p1DialTurn'),
    p2Name: document.getElementById('p2Name'),
    p2ScoreWrap: document.getElementById('p2ScoreWrap'),
    p2Score: document.getElementById('p2Score'),
    p2Last: document.getElementById('p2Last'),
    p2Stop: document.getElementById('p2Stop'),
    p2Dial: document.getElementById('p2Dial'),
    p2DialStatus: document.getElementById('p2DialStatus'),
    p2DialMain: document.getElementById('p2DialMain'),
    p2DialTurn: document.getElementById('p2DialTurn'),
    fullscreenBtn: document.getElementById('fullscreenBtn'),
    mergedScoreSection: document.getElementById('mergedScoreSection'),
    mgCard1: document.getElementById('mgCard1'),
    mgCard2: document.getElementById('mgCard2'),
    mgP1Name: document.getElementById('mgP1Name'),
    mgP2Name: document.getElementById('mgP2Name'),
    mgP1Score: document.getElementById('mgP1Score'),
    mgP2Score: document.getElementById('mgP2Score'),
    mgP1Status: document.getElementById('mgP1Status'),
    mgP2Status: document.getElementById('mgP2Status'),
    mgP1Timer: document.getElementById('mgP1Timer'),
    mgP2Timer: document.getElementById('mgP2Timer'),
    mgP1TimerLabel: document.getElementById('mgP1TimerLabel'),
    mgP2TimerLabel: document.getElementById('mgP2TimerLabel'),
    mgP1Last: document.getElementById('mgP1Last'),
    mgP2Last: document.getElementById('mgP2Last'),
    mgP1Stop: document.getElementById('mgP1Stop'),
    mgP2Stop: document.getElementById('mgP2Stop'),
    mgTurnCount: document.getElementById('mgTurnCount'),
    mgHistory: document.getElementById('mgHistory')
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
    els.picCounter.textContent = `${state.deckShown} / ${state.deckTotal}`;

    if (pic) {
      els.picDot.className = 'status-dot green';
      els.picLabel.textContent = `${pic.folder} — ${pic.name}`;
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
      els.picDot.className = 'status-dot';
      els.picLabel.textContent = 'No pictures uploaded yet';
      els.picStage.innerHTML = `
        <div class="picture-empty">
          <div class="picture-empty-icon">🖼️</div>
          <h3>Waiting for pictures from Admin Dashboard</h3>
          <p>Pictures uploaded on the Admin Dashboard appear here instantaneously.</p>
        </div>
      `;
    }

    // Participants & Scores
    const p1 = state.participants[1];
    const p2 = state.participants[2];

    els.p1Name.textContent = p1.name;
    els.p2Name.textContent = p2.name;
    els.p1Score.textContent = p1.score;
    els.p2Score.textContent = p2.score;

    const showScores = state.showScoreboardOnDisplay !== false;
    els.p1ScoreWrap.style.display = showScores ? 'inline-flex' : 'none';
    els.p2ScoreWrap.style.display = showScores ? 'inline-flex' : 'none';
    els.mergedScoreSection.style.display = showScores ? '' : 'none';

    els.p1Last.textContent = formatTime(p1.lastTurnMs);
    els.p1Stop.textContent = formatTime(p1.stoppedAtMs);
    els.p2Last.textContent = formatTime(p2.lastTurnMs);
    els.p2Stop.textContent = formatTime(p2.stoppedAtMs);

    // Dial statuses
    updateDialStatus(1, p1, state);
    updateDialStatus(2, p2, state);

    // Merged live scoreboard section
    els.mgP1Name.textContent = p1.name;
    els.mgP2Name.textContent = p2.name;
    els.mgP1Score.textContent = p1.score;
    els.mgP2Score.textContent = p2.score;
    els.mgP1Last.textContent = formatTime(p1.lastTurnMs);
    els.mgP2Last.textContent = formatTime(p2.lastTurnMs);
    els.mgP1Stop.textContent = formatTime(p1.stoppedAtMs);
    els.mgP2Stop.textContent = formatTime(p2.stoppedAtMs);
    const timerLabel = state.mode === 'countdown' ? 'TIME REMAINING' : 'TOTAL TIME';
    els.mgP1TimerLabel.textContent = timerLabel;
    els.mgP2TimerLabel.textContent = timerLabel;
    updateMergedStatus(1, p1, state);
    updateMergedStatus(2, p2, state);

    const history = state.turnHistory || [];
    els.mgTurnCount.textContent = history.length;
    const rows = history.slice(0, 8);
    els.mgHistory.innerHTML = rows.length
      ? rows
          .map(
            (h) => `
          <div class="scores-history-row">
            <span class="mono scoreboard-turn-num">#${h.turnNumber}</span>
            <span class="scoreboard-turn-action">${h.action}</span>
            <span class="scoreboard-turn-name">${h.participantName}</span>
            <span class="mono scoreboard-turn-time">${formatTime(h.turnMs)}</span>
          </div>`
          )
          .join('')
      : `<div class="scores-history-empty">No turns recorded yet.</div>`;

    if (state.visualCue) {
      showVisualCue(state.visualCue);
    }
  }

  function updateDialStatus(id, p, state) {
    const dial = id === 1 ? els.p1Dial : els.p2Dial;
    const statusEl = id === 1 ? els.p1DialStatus : els.p2DialStatus;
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

  function tickLoop() {
    if (currentState) {
      const t1 = computeParticipantLiveTimes(currentState, 1, clockOffset);
      const t2 = computeParticipantLiveTimes(currentState, 2, clockOffset);
      els.p1DialMain.textContent = formatTime(t1.displayMs);
      els.p1DialTurn.textContent = `Turn: ${formatTime(t1.turnMs)}`;
      els.p2DialMain.textContent = formatTime(t2.displayMs);
      els.p2DialTurn.textContent = `Turn: ${formatTime(t2.turnMs)}`;
      els.mgP1Timer.textContent = formatTime(t1.displayMs);
      els.mgP2Timer.textContent = formatTime(t2.displayMs);
    }
  }

  createShowSocket('display', {
    onConnectionChange(online) {
      els.connDot.className = `conn-dot ${online ? '' : 'offline'}`;
      els.connText.textContent = online ? 'Live Sync Connected' : 'Reconnecting...';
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

  setInterval(tickLoop, 40);
  tickLoop();
})();
