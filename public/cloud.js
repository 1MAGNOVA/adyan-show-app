// Supabase-backed realtime engine: cross-device state, scores, sounds, uploads, presence, clock sync.

(() => {
  const Core = window.ShowCore;

  function getConfig() {
    const cfg = window.ADYAN_CONFIG || {};
    return {
      url: String(cfg.supabaseUrl || '').trim(),
      key: String(cfg.supabaseAnonKey || '').trim(),
      bucket: cfg.storageBucket || 'show-images',
      table: cfg.stateTable || 'show_state',
      showId: cfg.showId || 'main'
    };
  }

  function isConfigured() {
    const c = getConfig();
    return !!(c.url && c.key && window.supabase && typeof window.supabase.createClient === 'function');
  }

  function targetMatches(target, role) {
    if (!target || target === 'both') return true;
    if (target === role) return true;
    if (target === 'scoreboard' && role === 'scores') return true;
    return false;
  }

  function createCloudShowEngine(role, { onState, onSound, onConnectionChange }) {
    const cfg = getConfig();
    const client = window.supabase.createClient(cfg.url, cfg.key, {
      auth: { persistSession: false, autoRefreshToken: false }
    });

    const clientId = Core.uid();
    const cacheKey = `adyan_cloud_${cfg.showId}_state`;
    const channel = client.channel(`adyan-show-${cfg.showId}`, {
      config: {
        broadcast: { self: false },
        presence: { key: clientId }
      }
    });

    let state = role === 'admin' ? loadCache() : Core.createInitialState();
    let lastPublicState = null;
    let clockOffset = 0;
    let isConnected = false;
    let countdownTimer = null;
    let persistTimer = null;
    let pendingPersist = false;
    let timeSyncTimer = null;
    let resubTimer = null;
    let destroyTimer = null;
    let destroyed = false;
    let adminHasLoaded = false;

    function loadCache() {
      try {
        const raw = localStorage.getItem(cacheKey);
        if (raw) return Core.normalizeState(JSON.parse(raw));
      } catch (_e) {}
      return Core.createInitialState();
    }

    function saveCache(s) {
      try {
        localStorage.setItem(cacheKey, JSON.stringify(s));
      } catch (_e) {}
    }

    function bcast(event, payload) {
      try {
        Promise.resolve(channel.send({ type: 'broadcast', event, payload })).catch(() => {});
      } catch (_e) {}
    }

    function setConnected(v) {
      if (isConnected === v) return;
      isConnected = v;
      if (onConnectionChange) onConnectionChange(v);
    }

    function getClients() {
      const counts = { admins: 0, displays: 0, scoreboards: 0 };
      try {
        const presence = channel.presenceState();
        Object.values(presence).forEach((list) => {
          (list || []).forEach((meta) => {
            if (!meta) return;
            if (meta.role === 'admin') counts.admins += 1;
            else if (meta.role === 'display') counts.displays += 1;
            else if (meta.role === 'scores') counts.scoreboards += 1;
          });
        });
      } catch (_e) {}
      if (role === 'admin' && counts.admins === 0) counts.admins = 1;
      return counts;
    }

    function buildPublicState() {
      return Core.getPublicState(state, { clients: getClients() });
    }

    function persistStateNow() {
      if (!pendingPersist) return;
      pendingPersist = false;
      client
        .from(cfg.table)
        .upsert({ id: cfg.showId, state, updated_at: new Date().toISOString() }, { onConflict: 'id' })
        .then(() => {})
        .catch((err) => console.warn('State persist failed:', err && err.message ? err.message : err));
    }

    function schedulePersist() {
      pendingPersist = true;
      clearTimeout(persistTimer);
      persistTimer = setTimeout(persistStateNow, 120);
    }

    function emitState() {
      saveCache(state);
      const pub = buildPublicState();
      lastPublicState = pub;
      onState(pub, 0);
      bcast('state', pub);
      schedulePersist();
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
      if (targetMatches(state.audioTarget, role)) {
        if (onSound) onSound(msg);
      }
      bcast('sound', msg);
    }

    function removeStorageFiles(paths) {
      const clean = paths.filter(Boolean);
      if (!clean.length) return;
      client.storage
        .from(cfg.bucket)
        .remove(clean)
        .catch(() => {});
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

      if (removedPics.length) {
        removeStorageFiles(removedPics.map((p) => p.path).filter(Boolean));
      }

      emitState();
    }

    async function uploadFiles(fileList) {
      const list = Array.from(fileList || []);
      if (!list.length) return { ok: true, uploaded: 0, failed: 0 };

      const uploaded = [];
      const failed = [];
      let cursor = 0;

      async function worker() {
        while (cursor < list.length) {
          const file = list[cursor++];
          const { folder, name } = Core.classifyFile(file);
          const id = Core.uid();
          const safe = String(name).replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 60) || 'image';
          const path = `${cfg.showId}/${id}-${safe}`;
          try {
            const res = await client.storage.from(cfg.bucket).upload(path, file, {
              cacheControl: '31536000',
              upsert: false,
              contentType: file.type || undefined
            });
            if (res && res.error) throw res.error;
            const pub = client.storage.from(cfg.bucket).getPublicUrl(path);
            const url = pub && pub.data ? pub.data.publicUrl : '';
            if (!url) throw new Error('No public URL returned');
            uploaded.push({ id, name, url, path, folder, shown: false });
          } catch (err) {
            failed.push({ name, message: err && err.message ? err.message : String(err) });
          }
        }
      }

      const workers = Math.min(4, list.length);
      await Promise.all(Array.from({ length: workers }, worker));

      if (uploaded.length) {
        state.pictures.push(...uploaded);
        Core.sortPictures(state.pictures);
        if (!state.currentPictureId && state.pictures.length > 0) {
          const deck = Core.getActiveDeck(state);
          if (deck.length > 0) state.currentPictureId = deck[0].id;
        }
        emitState();
      }

      if (failed.length && uploaded.length === 0) {
        throw new Error(failed[0].message);
      }
      if (failed.length) console.warn('Some uploads failed:', failed);

      return { ok: true, uploaded: uploaded.length, failed: failed.length };
    }

    function applyRemoteState(pub) {
      if (!pub) return;
      if (role === 'admin') return;
      lastPublicState = pub;
      onState(pub, clockOffset);
    }

    function handleRemoteSound(msg) {
      if (!msg) return;
      if (targetMatches(msg.target, role)) {
        if (onSound) onSound(msg);
      }
    }

    function requestState() {
      bcast('request_state', { clientId, role, timestamp: Date.now() });
    }

    async function fetchStateFromDb() {
      try {
        const { data, error } = await client
          .from(cfg.table)
          .select('state')
          .eq('id', cfg.showId)
          .limit(1);
        if (error || !data || !data.length) return;
        if (lastPublicState) return;
        const normalized = Core.normalizeState(data[0].state);
        const pub = Core.getPublicState(normalized, { clients: getClients() });
        applyRemoteState(pub);
      } catch (_e) {}
    }

    async function loadAdminStateFromDb() {
      try {
        const { data, error } = await client
          .from(cfg.table)
          .select('state')
          .eq('id', cfg.showId)
          .limit(1);
        if (error) {
          console.warn('Could not load state:', error.message);
          return false;
        }
        if (data && data.length && data[0].state) {
          state = Core.normalizeState(data[0].state);
          saveCache(state);
          return true;
        }
        return false;
      } catch (_e) {
        return false;
      }
    }

    function startTimeSync() {
      const ping = () =>
        bcast('time_ping', { clientId, clientTime: Date.now() });
      ping();
      clearInterval(timeSyncTimer);
      timeSyncTimer = setInterval(ping, 10000);
      if (!lastPublicState) {
        requestState();
        fetchStateFromDb();
        // Keep asking until we have state (in case admin opens after this screen)
        let tries = 0;
        const retry = setInterval(() => {
          if (lastPublicState || destroyed) {
            clearInterval(retry);
            return;
          }
          requestState();
          if (tries++ % 4 === 0) fetchStateFromDb();
        }, 1500);
        destroyTimer = retry;
      }
    }

    channel
      .on('broadcast', { event: 'state' }, ({ payload }) => {
        if (!payload) return;
        if (role === 'admin') {
          state = Core.normalizeState(payload);
          saveCache(state);
          lastPublicState = payload;
          onState(payload, 0);
          return;
        }
        lastPublicState = payload;
        onState(payload, clockOffset);
      })
      .on('broadcast', { event: 'sound' }, ({ payload }) => {
        handleRemoteSound(payload);
      })
      .on('broadcast', { event: 'request_state' }, () => {
        if (role === 'admin') {
          const pub = buildPublicState();
          bcast('state', pub);
        }
      })
      .on('broadcast', { event: 'time_ping' }, ({ payload }) => {
        if (role === 'admin' && payload) {
          bcast('time_pong', {
            clientId: payload.clientId,
            clientTime: payload.clientTime,
            adminTime: Date.now()
          });
        }
      })
      .on('broadcast', { event: 'time_pong' }, ({ payload }) => {
        if (role === 'admin' || !payload) return;
        if (payload.clientId !== clientId) return;
        const now = Date.now();
        const rtt = Math.max(0, now - payload.clientTime);
        clockOffset = payload.adminTime + rtt / 2 - now;
        if (lastPublicState) onState(lastPublicState, clockOffset);
      })
      .on('presence', { event: 'sync' }, () => {
        if (role !== 'admin') return;
        const pub = buildPublicState();
        lastPublicState = pub;
        onState(pub, 0);
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: cfg.table, filter: `id=eq.${cfg.showId}` }, (payload) => {
        if (role === 'admin') return;
        const row = payload && payload.new;
        if (!row || !row.state) return;
        const normalized = Core.normalizeState(row.state);
        const pub = Core.getPublicState(normalized, { clients: getClients() });
        applyRemoteState(pub);
      });

    function subscribe() {
      channel.subscribe(async (status) => {
        if (destroyed) return;
        if (status === 'SUBSCRIBED') {
          clearTimeout(resubTimer);
          setConnected(true);
          try {
            await channel.track({ role, clientId, joinedAt: Date.now() });
          } catch (_e) {}
          if (role === 'admin') {
            if (!adminHasLoaded) {
              await loadAdminStateFromDb();
              adminHasLoaded = true;
            }
            emitState();
          } else {
            requestState();
            fetchStateFromDb();
            startTimeSync();
          }
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          setConnected(false);
          if (!destroyed) {
            clearTimeout(resubTimer);
            resubTimer = setTimeout(() => {
              if (!destroyed) subscribe();
            }, 2500);
          }
        }
      });
    }

    subscribe();

    if (role === 'admin') {
      const initial = buildPublicState();
      lastPublicState = initial;
      onState(initial, 0);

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

    return {
      role,
      sendAction: handleAction,
      uploadFiles,
      getClockOffset() {
        return clockOffset;
      },
      destroy() {
        destroyed = true;
        clearInterval(countdownTimer);
        clearInterval(timeSyncTimer);
        clearInterval(destroyTimer);
        clearTimeout(persistTimer);
        clearTimeout(resubTimer);
        if (pendingPersist) persistStateNow();
        try {
          channel.unsubscribe();
          client.removeChannel(channel);
        } catch (_e) {}
      }
    };
  }

  window.ShowCloudEngine = {
    isConfigured,
    createCloudShowEngine
  };
})();
