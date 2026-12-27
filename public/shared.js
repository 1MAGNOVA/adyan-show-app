// Shared formatting, WebSocket sync, and export helpers

function formatTime(ms) {
  if (ms === null || ms === undefined || Number.isNaN(ms)) return '--:--.--';
  const clamped = Math.max(0, Math.floor(ms));
  const minutes = Math.floor(clamped / 60000);
  const seconds = Math.floor((clamped % 60000) / 1000);
  const centis = Math.floor((clamped % 1000) / 10);
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(centis).padStart(2, '0')}`;
}

async function resolvePictureUrl(url) {
  if (!url) return '';
  if (url.startsWith('idb://') && window.ShowLocalEngine) {
    return window.ShowLocalEngine.getImageUrlFromDB(url.slice(6));
  }
  return url;
}

function createShowSocket(role, { onState, onSound, onConnectionChange }) {
  let ws = null;
  let engine = null;
  let wsConnectedOnce = false;
  let fallbackActivated = false;
  let reconnectTimer = null;
  let clockOffset = 0;

  const handlers = {
    onState(state, offset) {
      if (typeof offset === 'number') clockOffset = offset;
      if (onState) onState(state, offset);
    },
    onSound: onSound ? (msg) => onSound(msg) : undefined,
    onConnectionChange: onConnectionChange ? (online) => onConnectionChange(online) : undefined
  };

  function activateFallback() {
    if (fallbackActivated || !window.ShowLocalEngine) return;
    fallbackActivated = true;
    engine = window.ShowLocalEngine.createLocalShowEngine(role, handlers);
  }

  function connect() {
    if (fallbackActivated) return;

    const forceLocal = window.location.search.includes('local=1');
    if (!forceLocal && window.ShowCloudEngine && window.ShowCloudEngine.isConfigured()) {
      engine = window.ShowCloudEngine.createCloudShowEngine(role, handlers);
      return;
    }

    if (window.location.hostname.endsWith('.vercel.app') || forceLocal) {
      activateFallback();
      return;
    }

    // On static hosts, WebSocket is not supported; fall back quickly if WS fails
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${proto}//${window.location.host}/ws?role=${encodeURIComponent(role)}`;

    try {
      ws = new WebSocket(url);
    } catch (_e) {
      activateFallback();
      return;
    }

    const fallbackTimer = setTimeout(() => {
      if (!wsConnectedOnce) {
        try { ws.close(); } catch (_e) {}
        activateFallback();
      }
    }, 1200);

    ws.onopen = () => {
      clearTimeout(fallbackTimer);
      wsConnectedOnce = true;
      if (onConnectionChange) onConnectionChange(true);
    };

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data);
        if (msg.type === 'STATE_SYNC' && msg.state) {
          if (msg.state.serverTime) {
            clockOffset = msg.state.serverTime - Date.now();
          }
          if (onState) onState(msg.state, clockOffset);
        } else if (msg.type === 'PLAY_SOUND') {
          if (onSound) onSound(msg);
        }
      } catch (e) {
        console.error('WS parse error', e);
      }
    };

    ws.onclose = () => {
      clearTimeout(fallbackTimer);
      if (!wsConnectedOnce) {
        activateFallback();
        return;
      }
      if (onConnectionChange) onConnectionChange(false);
      clearTimeout(reconnectTimer);
      reconnectTimer = setTimeout(connect, 1200);
    };

    ws.onerror = () => {
      if (!wsConnectedOnce) {
        clearTimeout(fallbackTimer);
        activateFallback();
      } else {
        ws.close();
      }
    };
  }

  connect();

  return {
    sendAction(action, payload = {}) {
      if (engine) {
        engine.sendAction(action, payload);
      } else if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'ACTION', action, payload }));
      }
    },
    async uploadFiles(files) {
      if (engine) {
        return await engine.uploadFiles(files);
      }
      const formData = new FormData();
      const relativePaths = [];
      files.forEach((f) => {
        formData.append('files', f);
        relativePaths.push(f.webkitRelativePath || f.name);
      });
      formData.append('relativePaths', JSON.stringify(relativePaths));
      const res = await fetch('/api/upload', { method: 'POST', body: formData });
      return res.json();
    },
    getClockOffset() {
      if (engine && typeof engine.getClockOffset === 'function') return engine.getClockOffset();
      return clockOffset;
    }
  };
}

function computeParticipantLiveTimes(state, participantId, clockOffset) {
  const p = state.participants[participantId];
  if (!p) return { displayMs: 0, turnMs: 0, totalMs: 0 };

  let extra = 0;
  if (state.isRunning && state.activeParticipant === participantId && state.lastTickAnchor) {
    extra = Math.max(0, (Date.now() + clockOffset) - state.lastTickAnchor);
  }

  const totalMs = p.totalElapsedMs + extra;
  const turnMs = p.currentTurnMs + extra;

  if (state.mode === 'countdown') {
    const remaining = Math.max(0, state.countdownDurationMs - turnMs);
    return { displayMs: remaining, turnMs, totalMs };
  }

  return { displayMs: totalMs, turnMs, totalMs };
}

function exportHistoryCSV(state) {
  const headers = ['Turn #', 'Time', 'Action', 'Participant', 'Picture', 'Folder', 'Turn Duration', 'Stopped At', `${state.participants[1].name} Score`, `${state.participants[2].name} Score`];
  const rows = state.turnHistory.map((item) => [
    item.turnNumber,
    new Date(item.timestamp).toLocaleTimeString(),
    item.action,
    item.participantName,
    item.pictureName,
    item.folder,
    formatTime(item.turnMs),
    formatTime(item.stoppedAtMs),
    item.p1Score,
    item.p2Score
  ]);

  const csvContent = [headers, ...rows]
    .map((r) => r.map((cell) => `"${String(cell ?? '').replace(/"/g, '""')}"`).join(','))
    .join('\n');

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `show-history-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function exportHistoryPDF(state) {
  const win = window.open('', '_blank', 'width=900,height=700');
  if (!win) {
    alert('Please allow popups to export PDF.');
    return;
  }
  const rowsHtml = state.turnHistory
    .map(
      (item) => `
      <tr>
        <td>${item.turnNumber}</td>
        <td>${new Date(item.timestamp).toLocaleTimeString()}</td>
        <td>${item.action}</td>
        <td>${item.participantName}</td>
        <td>${item.pictureName}</td>
        <td>${formatTime(item.turnMs)}</td>
        <td>${formatTime(item.stoppedAtMs)}</td>
        <td>${item.p1Score} - ${item.p2Score}</td>
      </tr>`
    )
    .join('');

  win.document.write(`
    <!DOCTYPE html>
    <html>
    <head>
      <title>${state.showTitle} - Show Report</title>
      <style>
        body { font-family: system-ui, -apple-system, sans-serif; padding: 32px; color: #111827; }
        h1 { margin: 0 0 4px; color: #0b5d42; }
        .meta { color: #6b7280; margin-bottom: 20px; font-size: 14px; }
        .scores { display: flex; gap: 20px; margin-bottom: 24px; }
        .score-box { border: 1px solid #d1d5db; border-radius: 10px; padding: 14px 20px; min-width: 180px; }
        .score-box strong { font-size: 24px; display: block; color: #0b5d42; }
        table { width: 100%; border-collapse: collapse; font-size: 13px; }
        th, td { border: 1px solid #e5e7eb; padding: 8px 10px; text-align: left; }
        th { background: #f3f4f6; font-weight: 600; }
      </style>
    </head>
    <body>
      <h1>${state.showTitle}</h1>
      <div class="meta">Generated ${new Date().toLocaleString()}</div>
      <div class="scores">
        <div class="score-box">
          <div>${state.participants[1].name}</div>
          <strong>${state.participants[1].score} pts</strong>
          <small>Total Time: ${formatTime(state.participants[1].totalElapsedMs)}</small>
        </div>
        <div class="score-box">
          <div>${state.participants[2].name}</div>
          <strong>${state.participants[2].score} pts</strong>
          <small>Total Time: ${formatTime(state.participants[2].totalElapsedMs)}</small>
        </div>
      </div>
      <table>
        <thead>
          <tr>
            <th>#</th><th>Time</th><th>Action</th><th>Participant</th><th>Picture</th><th>Turn</th><th>Stopped At</th><th>Score</th>
          </tr>
        </thead>
        <tbody>${rowsHtml || '<tr><td colspan="8">No turns recorded yet.</td></tr>'}</tbody>
      </table>
      <script>window.onload = () => { window.print(); };</script>
    </body>
    </html>
  `);
  win.document.close();
}

window.ShowShared = {
  formatTime,
  resolvePictureUrl,
  createShowSocket,
  computeParticipantLiveTimes,
  exportHistoryCSV,
  exportHistoryPDF
};
