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
          // Classic game-show wrong-answer buzzer: harsh double "BZZZT-BZZZT"
          const buzzer = (t, dur, mul = 1) => {
            this.playTone(117, 'sawtooth', now + t, dur, 0.6 * mul);
            this.playTone(123, 'square', now + t, dur, 0.42 * mul);
            this.playTone(58.5, 'sawtooth', now + t, dur, 0.38 * mul);
            this.playTone(234, 'square', now + t, dur, 0.14 * mul);
          };
          buzzer(0, 0.2, 1);
          buzzer(0.26, 0.26, 1.08);
          break;
        }

        case 'wrong_loud': {
          // Loud stadium wrong-answer buzzer: long aggressive triple buzz
          this.masterGain.gain.setValueAtTime(Math.min(2.4, volume * 2.2), now);
          const buzzer = (t, dur, mul = 1) => {
            this.playTone(117, 'sawtooth', now + t, dur, 0.85 * mul);
            this.playTone(123, 'square', now + t, dur, 0.65 * mul);
            this.playTone(58.5, 'sawtooth', now + t, dur, 0.6 * mul);
            this.playTone(234, 'square', now + t, dur, 0.22 * mul);
          };
          buzzer(0, 0.24, 1);
          buzzer(0.3, 0.24, 1.05);
          buzzer(0.6, 0.42, 1.12);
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
