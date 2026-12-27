(() => {
  const { formatTime, createShowSocket, computeParticipantLiveTimes } = window.ShowShared;

  let currentState = null;
  let clockOffset = 0;

  const els = {
    title: document.getElementById('scTitle'),
    subtitle: document.getElementById('scSubtitle'),
    connDot: document.getElementById('scConnDot'),
    connText: document.getElementById('scConnText'),
    modeBadge: document.getElementById('scModeBadge'),
    fullscreenBtn: document.getElementById('scFullscreenBtn'),
    lastAccent: document.getElementById('scLastAccent'),
    lastMsg: document.getElementById('scLastMsg'),
    lastTurn: document.getElementById('scLastTurn'),
    lastStopped: document.getElementById('scLastStopped'),
    card1: document.getElementById('scCard1'),
    card2: document.getElementById('scCard2'),
    p1Name: document.getElementById('scP1Name'),
    p2Name: document.getElementById('scP2Name'),
    p1Score: document.getElementById('scP1Score'),
    p2Score: document.getElementById('scP2Score'),
    p1Status: document.getElementById('scP1Status'),
    p2Status: document.getElementById('scP2Status'),
    p1Timer: document.getElementById('scP1Timer'),
    p2Timer: document.getElementById('scP2Timer'),
    p1TimerLabel: document.getElementById('scP1TimerLabel'),
    p2TimerLabel: document.getElementById('scP2TimerLabel'),
    p1Last: document.getElementById('scP1Last'),
    p2Last: document.getElementById('scP2Last'),
    p1Stop: document.getElementById('scP1Stop'),
    p2Stop: document.getElementById('scP2Stop'),
    turnCount: document.getElementById('scTurnCount'),
    history: document.getElementById('scHistory')
  };

  els.fullscreenBtn.addEventListener('click', () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen().catch(() => {});
    } else {
      document.exitFullscreen().catch(() => {});
    }
  });

  function statusLabel(status) {
    if (status === 'running') return '● RUNNING';
    if (status === 'paused') return '❚❚ PAUSED';
    if (status === 'stopped') return '■ STOPPED';
    if (status === 'timeup') return '⏰ TIME UP';
    return '● READY';
  }

  function updateStatusEl(el, id, p, state) {
    const isActive = state.activeParticipant === id && state.isRunning;
    const card = id === 1 ? els.card1 : els.card2;
    card.classList.toggle('active', isActive);
    card.classList.toggle('timeup', p.status === 'timeup');
    el.textContent = statusLabel(p.status);
    el.className = `dial-status p${id} ${p.status === 'running' ? 'running' : ''}`;
  }

  function renderState(state) {
    els.title.textContent = state.showTitle || 'ADYAN MYTC STOPWATCH';
    els.subtitle.textContent = state.showSubtitle || 'Live Scoreboard';
    els.modeBadge.textContent =
      state.mode === 'countdown'
        ? `Countdown (${Math.round(state.countdownDurationMs / 1000)}s)`
        : 'Mode: Stopwatch';

    const lr = state.lastRecorded || {};
    els.lastMsg.textContent = lr.message || 'Waiting for first turn stop...';
    els.lastAccent.className = `last-recorded-accent ${lr.participantId === 2 ? 'p2' : ''}`;
    els.lastTurn.textContent = formatTime(lr.lastTurnMs);
    els.lastStopped.textContent = formatTime(lr.stoppedAtMs);

    const p1 = state.participants[1];
    const p2 = state.participants[2];

    els.p1Name.textContent = p1.name;
    els.p2Name.textContent = p2.name;
    els.p1Score.textContent = p1.score;
    els.p2Score.textContent = p2.score;
    els.p1Last.textContent = formatTime(p1.lastTurnMs);
    els.p2Last.textContent = formatTime(p2.lastTurnMs);
    els.p1Stop.textContent = formatTime(p1.stoppedAtMs);
    els.p2Stop.textContent = formatTime(p2.stoppedAtMs);

    const timerLabel = state.mode === 'countdown' ? 'TIME REMAINING' : 'TOTAL TIME';
    els.p1TimerLabel.textContent = timerLabel;
    els.p2TimerLabel.textContent = timerLabel;

    updateStatusEl(els.p1Status, 1, p1, state);
    updateStatusEl(els.p2Status, 2, p2, state);

    const history = state.turnHistory || [];
    els.turnCount.textContent = history.length;
    const rows = history.slice(0, 8);
    els.history.innerHTML = rows.length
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
  }

  function tickLoop() {
    if (currentState) {
      const t1 = computeParticipantLiveTimes(currentState, 1, clockOffset);
      const t2 = computeParticipantLiveTimes(currentState, 2, clockOffset);
      els.p1Timer.textContent = formatTime(t1.displayMs);
      els.p2Timer.textContent = formatTime(t2.displayMs);
    }
    requestAnimationFrame(tickLoop);
  }

  createShowSocket('scores', {
    onConnectionChange(online) {
      els.connDot.className = `conn-dot ${online ? '' : 'offline'}`;
      els.connText.textContent = online ? 'Live' : 'Reconnecting...';
    },
    onState(state, offset) {
      currentState = state;
      clockOffset = offset;
      renderState(state);
    }
  });

  requestAnimationFrame(tickLoop);
})();
