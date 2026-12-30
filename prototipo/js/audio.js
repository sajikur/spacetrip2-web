// Sound made on the fly (Web Audio): the engine, the wind in the air, the rain, the thunder
// (arriving late from far lightning), the rush of hyperspace and the crackle of re-entry.
// It starts at the first touch (browsers want it so). Spacetrip · ideato da Mario Spiezio.

export class Sound {
	constructor() {
		this.ctx = null;
		this.on = true;
		const go = () => { this._start(); window.removeEventListener('pointerdown', go); window.removeEventListener('keydown', go); };
		window.addEventListener('pointerdown', go);
		window.addEventListener('keydown', go);
	}

	_noise(sec = 2) {
		const b = this.ctx.createBuffer(1, this.ctx.sampleRate * sec, this.ctx.sampleRate);
		const d = b.getChannelData(0);
		for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
		const s = this.ctx.createBufferSource();
		s.buffer = b;
		s.loop = true;
		return s;
	}

	_start() {
		if (this.ctx) return;
		const C = window.AudioContext || window.webkitAudioContext;
		if (!C) return;
		const c = this.ctx = new C();
		this.master = c.createGain();
		this.master.gain.value = this.on ? 0.8 : 0;
		this.master.connect(c.destination);
		// engine: two detuned saws, a little hum, through a soft filter
		this.eF = c.createBiquadFilter(); this.eF.type = 'lowpass'; this.eF.Q.value = 0.8;
		this.eG = c.createGain(); this.eG.gain.value = 0;
		this.o1 = c.createOscillator(); this.o1.type = 'sawtooth';
		this.o2 = c.createOscillator(); this.o2.type = 'sawtooth'; this.o2.detune.value = 9;
		this.o3 = c.createOscillator(); this.o3.type = 'sine';
		for (const o of [this.o1, this.o2, this.o3]) { o.connect(this.eF); o.start(); }
		this.eF.connect(this.eG).connect(this.master);
		// wind
		const n1 = this._noise();
		this.wF = c.createBiquadFilter(); this.wF.type = 'bandpass'; this.wF.Q.value = 0.7;
		this.wG = c.createGain(); this.wG.gain.value = 0;
		n1.connect(this.wF).connect(this.wG).connect(this.master); n1.start();
		// rain
		const n2 = this._noise();
		this.rF = c.createBiquadFilter(); this.rF.type = 'highpass'; this.rF.frequency.value = 1800;
		this.rG = c.createGain(); this.rG.gain.value = 0;
		n2.connect(this.rF).connect(this.rG).connect(this.master); n2.start();
		// hyperspace and re-entry
		const n3 = this._noise();
		this.hF = c.createBiquadFilter(); this.hF.type = 'bandpass'; this.hF.Q.value = 2.5;
		this.hG = c.createGain(); this.hG.gain.value = 0;
		n3.connect(this.hF).connect(this.hG).connect(this.master); n3.start();
		const n4 = this._noise();
		this.cF = c.createBiquadFilter(); this.cF.type = 'bandpass'; this.cF.frequency.value = 900; this.cF.Q.value = 0.9;
		this.cG = c.createGain(); this.cG.gain.value = 0;
		n4.connect(this.cF).connect(this.cG).connect(this.master); n4.start();
	}

	setOn(v) {
		this.on = v;
		if (this.master) this.master.gain.setTargetAtTime(v ? 0.8 : 0, this.ctx.currentTime, 0.1);
	}

	// a far lightning: a deep rumble, weaker and duller the further it is
	thunder(dist) {
		if (!this.ctx || !this.on) return;
		const c = this.ctx, t = c.currentTime;
		const s = this._noise(5);
		const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 520 - Math.min(dist / 25, 360);
		const g = c.createGain();
		const v = Math.min(1.2, 1800 / dist);
		g.gain.setValueAtTime(0, t);
		g.gain.linearRampToValueAtTime(v, t + 0.08 + dist / 40000);
		g.gain.setTargetAtTime(v * 0.5, t + 0.3, 0.4);
		g.gain.setTargetAtTime(0, t + 1.2, 1.3);
		s.connect(f).connect(g).connect(this.master);
		s.start(t);
		s.stop(t + 6);
	}

	// every frame: speed (m/s), throttle 0..1, air 0..1, rain 0..1, hyperspace 0..1, re-entry 0..1
	update(o) {
		if (!this.ctx) return;
		const t = this.ctx.currentTime, k = 0.12;
		const f = 42 + o.speed * 0.07 + o.throttle * 30;
		this.o1.frequency.setTargetAtTime(f, t, k);
		this.o2.frequency.setTargetAtTime(f * 1.5, t, k);
		this.o3.frequency.setTargetAtTime(f * 0.5, t, k);
		this.eF.frequency.setTargetAtTime(260 + o.throttle * 1400 + o.speed * 0.6, t, k);
		this.eG.gain.setTargetAtTime(0.035 + o.throttle * 0.05, t, k);
		const w = o.air * Math.min(o.speed / 500, 1.4);
		this.wF.frequency.setTargetAtTime(250 + o.speed * 1.4, t, k);
		this.wG.gain.setTargetAtTime(w * 0.16, t, 0.3);
		this.rG.gain.setTargetAtTime(o.rain * 0.09, t, 0.5);
		this.hF.frequency.setTargetAtTime(200 + o.hyper * 3800, t, 0.2);
		this.hG.gain.setTargetAtTime(o.hyper * 0.35, t, 0.2);
		this.cG.gain.setTargetAtTime(o.plasma * (0.25 + 0.2 * Math.random()), t, 0.03);
	}
}
