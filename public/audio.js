// Web Audio API Sound Engine for Game Show Buzzers, Right/Wrong Tones & Loud Mode
class ShowAudioEngine {
  constructor() {
    this.ctx = null;
    this.compressor = null;
    this.masterGain = null;
  }

  ensureContext() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AudioCtx();
      this.compressor = this.ctx.createDynamicsCompressor();
      this.compressor.threshold.setValueAtTime(-14, this.ctx.currentTime);
      this.compressor.knee.setValueAtTime(12, this.ctx.currentTime);
      this.compressor.ratio.setValueAtTime(8, this.ctx.currentTime);
      this.compressor.attack.setValueAtTime(0.003, this.ctx.currentTime);
      this.compressor.release.setValueAtTime(0.18, this.ctx.currentTime);

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.setValueAtTime(0.9, this.ctx.currentTime);

      this.compressor.connect(this.masterGain);
      this.masterGain.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  playTone(freq, type, startTime, duration, peakGain = 0.5, endFreq = null) {
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, startTime);
    if (endFreq !== null) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), startTime + duration);
    }

    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(peakGain, startTime + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

    osc.connect(gain);
    gain.connect(this.compressor);
    osc.start(startTime);
    osc.stop(startTime + duration + 0.02);
  }

  playBuzz(freq, startTime, duration, peakGain = 0.6) {
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(3200, startTime);
    filter.Q.setValueAtTime(1.2, startTime);

    const layers = [
      { type: 'sawtooth', mult: 1, gain: peakGain },
      { type: 'square', mult: 1.013, gain: peakGain * 0.7 },
      { type: 'sawtooth', mult: 0.5, gain: peakGain * 0.55 },
      { type: 'square', mult: 2.02, gain: peakGain * 0.18 }
    ];
    layers.forEach((layer) => {
      const osc = this.ctx.createOscillator();
      osc.type = layer.type;
      osc.frequency.setValueAtTime(freq * layer.mult, startTime);
      osc.connect(filter);
      osc.start(startTime);
      osc.stop(startTime + duration + 0.05);
    });

    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(peakGain, startTime + 0.012);
    gain.gain.setValueAtTime(peakGain, startTime + Math.max(0.02, duration - 0.07));
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);
    filter.connect(gain);
    gain.connect(this.compressor);
  }

  playBrass(freq, startTime, duration, peakGain = 0.5, endFreq = null, wah = false) {
    const osc = this.ctx.createOscillator();
    const osc2 = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();

    osc.type = 'sawtooth';
    osc2.type = 'square';
    osc.frequency.setValueAtTime(freq, startTime);
    osc2.frequency.setValueAtTime(freq * 1.004, startTime);
    if (endFreq !== null) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), startTime + duration);
      osc2.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq * 1.004), startTime + duration);
    }

    filter.type = 'lowpass';
    filter.Q.setValueAtTime(2.5, startTime);
    if (wah) {
      filter.frequency.setValueAtTime(650, startTime);
      filter.frequency.linearRampToValueAtTime(2400, startTime + 0.05);
      filter.frequency.exponentialRampToValueAtTime(650, startTime + duration);
    } else {
      filter.frequency.setValueAtTime(2200, startTime);
      filter.frequency.exponentialRampToValueAtTime(900, startTime + duration);
    }

    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(peakGain, startTime + 0.025);
    gain.gain.setValueAtTime(peakGain * 0.85, startTime + duration * 0.75);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

    osc.connect(filter);
    osc2.connect(filter);
    filter.connect(gain);
    gain.connect(this.compressor);
    osc.start(startTime);
    osc2.start(startTime);
    osc.stop(startTime + duration + 0.03);
    osc2.stop(startTime + duration + 0.03);
  }

  play(soundId, { volume = 0.9, loud = false } = {}) {
    try {
      this.ensureContext();
      const now = this.ctx.currentTime;
      const boost = loud ? 1.85 : 1.0;
      this.masterGain.gain.setValueAtTime(Math.min(2.0, Math.max(0.05, volume * boost)), now);

      switch (soundId) {
        case 'switch': {
          this.playTone(660, 'sine', now, 0.09, 0.45);
          this.playTone(880, 'triangle', now + 0.06, 0.11, 0.4);
          break;
        }

        case 'pass': {
          this.playTone(523.25, 'sine', now, 0.12, 0.4, 392);
          this.playTone(440, 'triangle', now + 0.11, 0.14, 0.35, 349.23);
          break;
        }

        case 'tick': {
          this.playTone(1046.5, 'sine', now, 0.055, 0.25);
          break;
        }

        case 'correct': {
          // Bright uplifting chime
          const notes = [523.25, 659.25, 783.99, 1046.5];
          notes.forEach((f, i) => {
            this.playTone(f, 'triangle', now + i * 0.075, 0.32, 0.55);
            this.playTone(f * 2, 'sine', now + i * 0.075, 0.25, 0.2);
          });
          break;
        }

        case 'correct_loud': {
          // Loud show victory fanfare
          this.masterGain.gain.setValueAtTime(Math.min(2.2, volume * 2.0), now);
          const fanfare = [
            { f: 523.25, t: 0, d: 0.16 },
            { f: 659.25, t: 0.09, d: 0.16 },
            { f: 783.99, t: 0.18, d: 0.16 },
            { f: 1046.5, t: 0.28, d: 0.65 }
          ];
          fanfare.forEach((n) => {
            this.playTone(n.f, 'sawtooth', now + n.t, n.d, 0.45);
            this.playTone(n.f, 'triangle', now + n.t, n.d, 0.7);
            this.playTone(n.f * 1.5, 'sine', now + n.t, n.d, 0.35);
          });
          break;
        }

        case 'wrong': {
          // Family Feud-style wrong answer buzzer: single loud, flat, harsh electronic buzz
          this.playBuzz(147, now, 0.72, 0.62);
          break;
        }

        case 'wrong_loud': {
          // Same iconic single-hit strike buzzer, bigger and longer
          this.masterGain.gain.setValueAtTime(Math.min(2.4, volume * 2.1), now);
          this.playBuzz(139, now, 1.05, 0.85);
          break;
        }

        case 'buzzer': {
          // Classic game show buzzer
          this.playTone(220, 'sawtooth', now, 0.48, 0.65);
          this.playTone(227, 'square', now, 0.48, 0.45);
          this.playTone(110, 'sawtooth', now, 0.48, 0.45);
          break;
        }

        case 'buzzer_loud': {
          // Mega stadium / show buzzer
          this.masterGain.gain.setValueAtTime(Math.min(2.4, volume * 2.2), now);
          this.playTone(185, 'sawtooth', now, 0.72, 0.95);
          this.playTone(192, 'square', now, 0.72, 0.8);
          this.playTone(92.5, 'sawtooth', now, 0.72, 0.75);
          this.playTone(370, 'sawtooth', now, 0.72, 0.45);
          break;
        }

        case 'horn': {
          // Loud dual-tone airhorn
          this.masterGain.gain.setValueAtTime(Math.min(2.4, volume * 2.2), now);
          this.playTone(349.23, 'sawtooth', now, 0.55, 0.8);
          this.playTone(440, 'sawtooth', now, 0.55, 0.75);
          this.playTone(355, 'square', now, 0.55, 0.45);
          break;
        }

        case 'timeup': {
          // Urgent triple alarm
          this.masterGain.gain.setValueAtTime(Math.min(2.4, volume * 2.1), now);
          [0, 0.22, 0.44].forEach((offset) => {
            this.playTone(880, 'square', now + offset, 0.16, 0.7);
            this.playTone(440, 'sawtooth', now + offset, 0.16, 0.65);
          });
          break;
        }

        default:
          this.playTone(587.33, 'sine', now, 0.15, 0.4);
          break;
      }
    } catch (err) {
      console.warn('Audio playback skipped:', err);
    }
  }
}

window.showAudio = new ShowAudioEngine();
