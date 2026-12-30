// Flying: a gentle flight model (turns bank the ship, everything eases in and out) and a
// camera that follows on springs, so nothing jerks. Positions are absolute metres in float64;
// the scene works relative to a floating origin (main.js).
import * as THREE from './three/three.module.js';

const ease = (dt, tau) => 1 - Math.exp(-dt / tau);

export class Flight {
	constructor(H) {
		this.H = H;
		this.pos = new THREE.Vector3(0, 0, 0);   // absolute
		this.yaw = 0.6;
		this.pitch = 0;
		this.roll = 0;
		this.yawRate = 0;
		this.pitchRate = 0;
		this.speed = 110;           // m/s
		this.throttle = 0.25;       // 0..1
		this.mode = 'auto';         // auto | manuale
		this.joy = new THREE.Vector2();
		this.alt = 0;
		this.cruise = 260;          // height above the ground kept by the autopilot
		this.t = 0;
		this.pos.y = H.ground(0, 0) + this.cruise;
		this.fwd = new THREE.Vector3();
		this.up = new THREE.Vector3();
		this.quat = new THREE.Quaternion();
	}

	targetSpeed() {
		return 60 + this.throttle * this.throttle * 540;
	}

	// highest ground ahead along the way (water counts as ground)
	_ahead(d0, d1, n) {
		let m = -1e9;
		const sx = -Math.sin(this.yaw), sz = -Math.cos(this.yaw);
		for (let i = 0; i <= n; i++) {
			const d = d0 + (d1 - d0) * i / n;
			m = Math.max(m, this.H.ground(this.pos.x + sx * d, this.pos.z + sz * d));
		}
		return m;
	}

	step(dt) {
		this.t += dt;
		const H = this.H;
		const g = H.ground(this.pos.x, this.pos.z);
		this.alt = this.pos.y - g;
		if (this.ctl) {
			// the trip to space flies the ship: take-off and descent (trip.js)
			const c = this.ctl;
			this.speed += (c.speed - this.speed) * ease(dt, 2.2);
			this.pitch += (c.pitch - this.pitch) * ease(dt, 1.4);
			this.yawRate *= 1 - ease(dt, 1.2);
			this.yaw += this.yawRate * dt;
			this.roll += (Math.sin(this.t * 0.4) * 0.05 - this.roll) * ease(dt, 0.8);
			const cp0 = Math.cos(this.pitch);
			this.fwd.set(-Math.sin(this.yaw) * cp0, Math.sin(this.pitch), -Math.cos(this.yaw) * cp0);
			this.pos.x += this.fwd.x * this.speed * dt;
			this.pos.z += this.fwd.z * this.speed * dt;
			this.pos.y += c.vy * dt;
			this.pos.y = Math.max(this.pos.y, H.ground(this.pos.x, this.pos.z) + 30);
			this.quat.setFromEuler(new THREE.Euler(this.pitch, this.yaw, this.roll, 'YXZ'));
			return;
		}
		this.speed += (this.targetSpeed() - this.speed) * ease(dt, 1.6);
		let wantYawRate, wantPitch;
		if (this.mode === 'auto') {
			// wander: a slow turn that changes now and then
			const w = Math.sin(this.t * 0.05) * 0.6 + Math.sin(this.t * 0.013 + 1.7) * 0.4;
			wantYawRate = w * 0.12;
			const ahead = Math.max(g, this._ahead(this.speed * 1.0, this.speed * 6.0, 5));
			const want = ahead + this.cruise;
			const vs = Math.max(-35, Math.min(55, (want - this.pos.y) * 0.45));
			wantPitch = Math.atan2(vs, this.speed);
		} else {
			wantYawRate = -this.joy.x * 0.85;
			this.pitchRate += (this.joy.y * 0.75 - this.pitchRate) * ease(dt, 0.3);
			wantPitch = this.pitch + this.pitchRate * dt;
			// never into the ground: below 40 m the nose comes up by itself
			const minAlt = 40 + this.speed * 0.25;
			const ahead = this._ahead(this.speed * 0.8, this.speed * 3, 3);
			const clear = this.pos.y - Math.max(g, ahead);
			if (clear < minAlt) wantPitch = Math.max(wantPitch, Math.atan2((minAlt - clear) * 0.8, this.speed));
		}
		wantPitch = Math.max(-1.1, Math.min(1.1, wantPitch));
		this.yawRate += (wantYawRate - this.yawRate) * ease(dt, 0.45);
		this.yaw += this.yawRate * dt;
		this.pitch += (wantPitch - this.pitch) * ease(dt, this.mode === 'auto' ? 0.9 : 0.12);
		// banking into the turn, as a plane does
		const wantRoll = this.yawRate * 1.15 * Math.min(this.speed / 120, 1.6);
		this.roll += (Math.max(-1.2, Math.min(1.2, wantRoll)) - this.roll) * ease(dt, 0.5);
		const cp = Math.cos(this.pitch);
		this.fwd.set(-Math.sin(this.yaw) * cp, Math.sin(this.pitch), -Math.cos(this.yaw) * cp);
		this.pos.addScaledVector(this.fwd, this.speed * dt);
		const floor = H.ground(this.pos.x, this.pos.z) + 8;
		if (this.pos.y < floor) this.pos.y = floor;
		// the ceiling, for now: above it the trip to space will begin
		if (this.pos.y > 40000) { this.pos.y = 40000; if (this.pitch > 0) this.pitch *= 0.9; }
		const e = new THREE.Euler(this.pitch, this.yaw, this.roll, 'YXZ');
		this.quat.setFromEuler(e);
	}
}

// the camera: follows the ship on a spring (critically damped), looks a little ahead
export class ChaseCam {
	constructor(camera) {
		this.cam = camera;
		this.view = 'inseguimento';
		this.p = new THREE.Vector3();
		this.o = new THREE.Vector3();
		this._t = new THREE.Vector3();
		this.v = new THREE.Vector3();
		this.look = new THREE.Vector3();
		this.first = true;
		this.roll = 0;
	}

	step(dt, f, H, origin) {
		const yawQ = new THREE.Quaternion().setFromEuler(new THREE.Euler(f.pitch * 0.6, f.yaw, 0, 'YXZ'));
		let off, lookAhead, omega;
		if (this.view === 'abitacolo') {
			off = new THREE.Vector3(0, 1.05, -2.2).applyQuaternion(f.quat);
			lookAhead = 60;
			omega = 60;
		} else if (this.view === 'laterale') {
			off = new THREE.Vector3(26, 5, -4).applyQuaternion(yawQ);
			lookAhead = 5;
			omega = 3.5;
		} else {
			const k = Math.min(f.speed / 300, 1);
			off = new THREE.Vector3(0, 5.2 + 1.5 * k, 21 + 6 * k).applyQuaternion(yawQ);
			lookAhead = 40;
			omega = 5.5;
		}
		// the spring works on where the camera sits around the ship (not on the world), so it stays
		// close at any speed and only lags behind in the turns
		if (this.first) {
			this.o.copy(off);
			this.v.set(0, 0, 0);
			this.first = false;
		}
		const x = this._t.copy(this.o).sub(off);
		const a = x.multiplyScalar(-omega * omega).addScaledVector(this.v, -2 * omega);
		this.v.addScaledVector(a, dt);
		this.o.addScaledVector(this.v, dt);
		if (this.view === 'abitacolo') this.o.copy(off);
		this.p.copy(f.pos).add(this.o);
		// keep above the ground
		const gmin = H.ground(this.p.x, this.p.z) + 3;
		if (this.p.y < gmin) this.p.y = gmin;
		const lk = this._t.copy(f.pos).addScaledVector(f.fwd, lookAhead);
		this.look.lerp(lk, ease(dt, 0.05));
		if (this.look.distanceTo(lk) > 400) this.look.copy(lk);
		this.cam.position.set(this.p.x - origin.x, this.p.y, this.p.z - origin.y);
		this.cam.up.set(0, 1, 0);
		this.cam.lookAt(this.look.x - origin.x, this.look.y, this.look.z - origin.y);
		// a hint of the ship's bank in the camera
		this.roll += (f.roll * (this.view === 'abitacolo' ? 1 : 0.22) - this.roll) * ease(dt, 0.35);
		this.cam.rotateZ(this.roll);
		const fov = 60 + Math.min(f.speed / 600, 1) * 10;
		if (Math.abs(this.cam.fov - fov) > 0.05) {
			this.cam.fov += (fov - this.cam.fov) * ease(dt, 1.0);
			this.cam.updateProjectionMatrix();
		}
	}
}
