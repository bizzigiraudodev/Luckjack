// Sonido sintetizado: motor (osciladores) + piedritas/derrape (ruido filtrado). Sin archivos.
export class CarAudio {
  constructor() {
    this.ctx = null;
    this.muted = false;
  }

  start() {
    if (this.ctx) { this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = (this.ctx = new AC());
    this.master = ctx.createGain(); this.master.gain.value = this.muted ? 0 : 0.5;
    this.master.connect(ctx.destination);

    // motor: dos osciladores desafinados + filtro
    this.engFilter = ctx.createBiquadFilter(); this.engFilter.type = 'lowpass'; this.engFilter.frequency.value = 900; this.engFilter.Q.value = 4;
    this.engGain = ctx.createGain(); this.engGain.gain.value = 0.18;
    this.osc1 = ctx.createOscillator(); this.osc1.type = 'sawtooth';
    this.osc2 = ctx.createOscillator(); this.osc2.type = 'square';
    this.sub = ctx.createOscillator(); this.sub.type = 'sine';
    const g2 = ctx.createGain(); g2.gain.value = 0.35;
    const gs = ctx.createGain(); gs.gain.value = 0.6;
    this.osc1.connect(this.engFilter); this.osc2.connect(g2).connect(this.engFilter); this.sub.connect(gs).connect(this.engFilter);
    this.engFilter.connect(this.engGain).connect(this.master);
    for (const o of [this.osc1, this.osc2, this.sub]) o.start();

    // ruido para ripio y derrape
    const buf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    const mkNoise = (type, freq, q) => {
      const src = ctx.createBufferSource(); src.buffer = buf; src.loop = true;
      const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
      const g = ctx.createGain(); g.gain.value = 0;
      src.connect(f).connect(g).connect(this.master); src.start();
      return { f, g };
    };
    this.gravel = mkNoise('bandpass', 1800, 0.6);
    this.screech = mkNoise('bandpass', 2600, 6);
    this.thud = mkNoise('lowpass', 200, 1);
  }

  setMuted(m) {
    this.muted = m;
    if (this.master) this.master.gain.value = m ? 0 : 0.5;
  }

  update(car) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const rpm = car.rpm;
    const f = (rpm / 60) * 2; // 4 cilindros: 2 explosiones por vuelta
    this.osc1.frequency.setTargetAtTime(f, t, 0.03);
    this.osc2.frequency.setTargetAtTime(f * 1.01, t, 0.03);
    this.sub.frequency.setTargetAtTime(f * 0.5, t, 0.03);
    const load = Math.max(car.throttle, car.revOnly || 0);
    this.engFilter.frequency.setTargetAtTime(500 + load * 1600 + rpm * 0.15, t, 0.05);
    this.engGain.gain.setTargetAtTime(0.1 + load * 0.12, t, 0.05);

    let gravel = 0, screech = 0;
    for (const w of car.wheels) {
      if (!w.contact) continue;
      if (w.surf !== 2) gravel += Math.min(1, (car.speed / 25) * 0.4 + w.slipVel / 12);
      else screech += Math.max(0, (w.slipVel - 3) / 10);
    }
    this.gravel.g.gain.setTargetAtTime(Math.min(0.35, gravel * 0.07), t, 0.05);
    this.screech.g.gain.setTargetAtTime(Math.min(0.2, screech * 0.06), t, 0.05);
    if (car.impact > 4) {
      this.thud.g.gain.cancelScheduledValues(t);
      this.thud.g.gain.setValueAtTime(Math.min(1.2, car.impact * 0.08), t);
      this.thud.g.gain.exponentialRampToValueAtTime(0.001, t + 0.35);
    }
  }
}
