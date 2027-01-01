// Zero-dependency procedural Web Audio API soundboard for TV party atmosphere.

class SoundBoard {
  constructor() {
    this.ctx = null;
    this.muted = false;
  }

  unlock() {
    if (this.muted) return;
    if (!this.ctx && typeof window !== 'undefined') {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  setMuted(muted) {
    this.muted = Boolean(muted);
  }

  _tone({ freq = 440, type = 'triangle', duration = 0.14, gain = 0.12, endFreq = null, delay = 0 }) {
    if (this.muted || !this.ctx) return;
    const now = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const vol = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (endFreq !== null) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), now + duration);
    }
    vol.gain.setValueAtTime(0.0001, now);
    vol.gain.linearRampToValueAtTime(gain, now + 0.012);
    vol.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(vol);
    vol.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  playJoin() {
    this.unlock();
    this._tone({ freq: 523.25, duration: 0.12, gain: 0.1, type: 'triangle' });
    this._tone({ freq: 659.25, duration: 0.16, gain: 0.11, type: 'triangle', delay: 0.07 });
  }

  playRoundStart() {
    this.unlock();
    this._tone({ freq: 293.66, duration: 0.18, gain: 0.11, type: 'sawtooth' });
    this._tone({ freq: 440, duration: 0.18, gain: 0.11, type: 'triangle', delay: 0.09 });
    this._tone({ freq: 587.33, duration: 0.34, gain: 0.13, type: 'triangle', delay: 0.18 });
  }

  playLockIn() {
    this.unlock();
    this._tone({ freq: 392, endFreq: 520, duration: 0.09, gain: 0.07, type: 'sine' });
  }

  playTick(urgent = false) {
    this.unlock();
    this._tone({
      freq: urgent ? 980 : 620,
      endFreq: urgent ? 740 : 480,
      duration: urgent ? 0.06 : 0.045,
      gain: urgent ? 0.09 : 0.05,
      type: urgent ? 'square' : 'triangle'
    });
  }

  playPass() {
    this.unlock();
    this._tone({ freq: 340, endFreq: 760, duration: 0.12, gain: 0.1, type: 'triangle' });
  }

  playBsAlert() {
    this.unlock();
    this._tone({ freq: 240, duration: 0.13, gain: 0.12, type: 'sawtooth' });
    this._tone({ freq: 180, duration: 0.22, gain: 0.12, type: 'sawtooth', delay: 0.11 });
  }

  playReveal() {
    this.unlock();
    const notes = [330, 415.3, 493.88, 659.25];
    notes.forEach((n, i) => {
      this._tone({ freq: n, duration: 0.22, gain: 0.09, type: 'triangle', delay: i * 0.055 });
    });
  }

  playBoom() {
    this.unlock();
    if (this.muted || !this.ctx) return;
    const now = this.ctx.currentTime;
    // White-noise blast
    const bufferSize = this.ctx.sampleRate * 0.65;
    const buffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / bufferSize, 1.8);
    }
    const noise = this.ctx.createBufferSource();
    noise.buffer = buffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(950, now);
    filter.frequency.exponentialRampToValueAtTime(90, now + 0.6);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.32, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.65);

    noise.connect(filter);
    filter.connect(gain);
    gain.connect(this.ctx.destination);
    noise.start(now);

    this._tone({ freq: 140, endFreq: 38, duration: 0.52, gain: 0.24, type: 'sine' });
  }

  playFanfare() {
    this.unlock();
    const chord = [523.25, 659.25, 783.99, 1046.5];
    chord.forEach((n, i) => {
      this._tone({ freq: n, duration: 0.45, gain: 0.1, type: 'triangle', delay: i * 0.08 });
    });
    this._tone({ freq: 1046.5, duration: 0.65, gain: 0.12, type: 'triangle', delay: 0.36 });
  }

  playReaction() {
    this.unlock();
    this._tone({ freq: 720, endFreq: 980, duration: 0.07, gain: 0.035, type: 'sine' });
  }
}

export const sound = new SoundBoard();
