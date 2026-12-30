// The voyage: take-off out of the air, the planet seen from orbit, hyperspace towards the next
// world, and the arrival (the page starts again on the new planet, seen from space, then the
// descent through the air with the plasma of re-entry). Spacetrip · ideato da Mario Spiezio.
import * as THREE from './three/three.module.js';
import { ATMO_UNIFORMS, makeSky } from './atmosphere.js';

const R = 800000;            // the planet's radius (the same as the curvature of the ground)
const ss = (a, b, x) => { const t = Math.min(Math.max((x - a) / (b - a), 0), 1); return t * t * (3 - 2 * t); };

const NOISE3 = /* glsl */ `
float h31(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
float vn3(vec3 p) {
	vec3 i = floor(p), f = fract(p);
	vec3 u = f * f * (3.0 - 2.0 * f);
	return mix(mix(mix(h31(i), h31(i + vec3(1, 0, 0)), u.x), mix(h31(i + vec3(0, 1, 0)), h31(i + vec3(1, 1, 0)), u.x), u.y),
		mix(mix(h31(i + vec3(0, 0, 1)), h31(i + vec3(1, 0, 1)), u.x), mix(h31(i + vec3(0, 1, 1)), h31(i + vec3(1, 1, 1)), u.x), u.y), u.z);
}
float fbm3(vec3 p) { float a = 0.0, b = 0.5; for (int i = 0; i < 6; i++) { a += b * vn3(p); p = p * 2.03 + 7.1; b *= 0.5; } return a; }
`;

// the whole planet seen from space: continents, seas, ice, gas bands, clouds, night side, air
const GLOBE_FRAG = /* glsl */ `
precision highp float;
${NOISE3}
uniform vec3 uSunD;
uniform vec3 uLow, uHigh, uRock, uSand, uSnow, uWater, uShal, uSkyH;
uniform vec4 uK;      // sea level (0..1), gas, real, lava
uniform vec4 uK2;     // ice, clouds, air, snow line
uniform vec3 uSeed;
uniform float uT;
uniform mat3 uRot;
varying vec3 vN;
varying vec3 vW;
void main() {
	vec3 nw = normalize(vN);
	vec3 n = uRot * nw;                // the surface turns under the ship
	vec3 q = n * 2.2 + uSeed;
	float e = fbm3(q) * 0.75 + fbm3(q * 4.0) * 0.25 + (fbm3(q * 33.0) - 0.5) * 0.06;
	float fine = fbm3(q * 90.0) * 0.6 + fbm3(q * 260.0) * 0.4;   // detail seen from low orbit
	vec3 col;
	float spec = 0.0;
	float glow = 0.0;
	if (uK.y > 0.5) {
		float b = n.y * 9.0 + fbm3(q * vec3(2.0, 0.5, 2.0)) * 3.0;
		col = mix(uLow, uRock, 0.5 + 0.5 * sin(b * 2.3));
		col = mix(col, uHigh, smoothstep(0.6, 1.0, sin(b * 5.1 + 1.0)) * 0.5);
		col = mix(col, uSand, smoothstep(0.55, 0.8, fbm3(q * 3.0)) * 0.4);
	} else {
		float sea = uK.x;
		bool wet = e < sea;
		if (wet) {
			col = mix(uWater * 0.6, uShal, smoothstep(sea - 0.07, sea, e) * 0.6);
			spec = uK.w > 0.5 ? 0.0 : (uK2.x > 0.5 ? 0.2 : 1.0);
			if (uK.w > 0.5) glow = 1.0 - smoothstep(sea - 0.1, sea, e) * 0.5;
		} else {
			float hgt = (e - sea) / max(1.0 - sea, 0.1);
			col = mix(uLow, uHigh, smoothstep(0.08, 0.45, hgt + 0.15 * (fbm3(q * 9.0) - 0.5)));
			col = mix(col, uRock, smoothstep(0.35, 0.7, hgt) * 0.7);
			col = mix(col, uSand, (1.0 - smoothstep(0.0, 0.05, hgt)) * step(-0.5, sea) * 0.8);
			col *= (0.85 + 0.3 * fbm3(q * 14.0)) * (0.8 + 0.4 * fine);
			if (uK.z > 0.5) {
				// bare worlds: craters as dark and light rings
				float c1 = fbm3(q * 7.0);
				col = mix(col, uHigh * 0.8, smoothstep(0.62, 0.66, c1) * (1.0 - smoothstep(0.66, 0.72, c1)) * 0.6);
			}
			col = mix(col, uSnow, smoothstep(uK2.w - 0.05, uK2.w + 0.05, hgt));
			if (uK.w > 0.5) glow = smoothstep(0.62, 0.7, fbm3(q * 10.0)) * 0.5;
		}
		// ice at the poles
		float pole = smoothstep(0.82, 0.9, abs(n.y) + 0.05 * fbm3(q * 6.0));
		col = mix(col, uSnow, pole * (uK2.x > 0.5 ? 1.0 : (uK.z > 0.5 ? 0.3 : 0.9)));
		if (uK2.x > 0.5) col = mix(col, uSnow, 0.5);
	}
	vec3 v = normalize(cameraPosition - vW);
	float ndl = dot(nw, uSunD);
	float lit = smoothstep(-0.08, 0.25, ndl);
	vec3 c = col * (max(ndl, 0.0) * 1.6 + 0.015);
	// clouds, turning a little faster than the ground
	if (uK2.y > 0.01 && uK.y < 0.5) {
		vec3 cq = (uRot * nw) * 3.5 + uSeed * 1.7 + vec3(uT * 0.004, 0.0, 0.0);
		float cl = smoothstep(0.62 - uK2.y * 0.3, 0.82 - uK2.y * 0.2, fbm3(cq) * 0.7 + fbm3(cq * 3.0) * 0.3);
		c = mix(c, vec3(0.95) * (max(ndl, 0.0) * 1.6 + 0.02), cl * 0.9);
		spec *= 1.0 - cl;
	}
	// the sun glinting on the seas
	vec3 h = normalize(v + uSunD);
	c += vec3(1.0, 0.95, 0.85) * pow(max(dot(nw, h), 0.0), 120.0) * spec * 2.0 * lit;
	// lava and glowing ground on the night side
	c += vec3(1.0, 0.35, 0.08) * glow * (1.0 - lit * 0.7) * 0.8;
	// the air: a bright rim on the day side, and a blue-ish haze over everything lit
	float fr = pow(1.0 - max(dot(nw, v), 0.0), 3.0);
	c = mix(c, uSkyH * 1.1 * lit, uK2.z * (0.04 + 0.55 * fr * fr) * lit);
	gl_FragColor = vec4(c, 1.0);
}`;
const GLOBE_VERT = /* glsl */ `
varying vec3 vN;
varying vec3 vW;
void main() {
	vN = normalize(mat3(modelMatrix) * normal);
	vec4 w = modelMatrix * vec4(position, 1.0);
	vW = w.xyz;
	gl_Position = projectionMatrix * viewMatrix * w;
}`;
// the glow of the air beyond the edge of the planet
const HALO_FRAG = /* glsl */ `
precision highp float;
uniform vec3 uSunD;
uniform vec3 uSkyH;
uniform float uAir;
varying vec3 vN;
varying vec3 vW;
void main() {
	vec3 n = normalize(vN);
	vec3 v = normalize(cameraPosition - vW);
	float rim = pow(max(dot(n, v), 0.0), 2.2);
	float lit = smoothstep(-0.3, 0.3, dot(n, uSunD));
	gl_FragColor = vec4(uSkyH * rim * lit * uAir * 1.6, 1.0);
}`;
const RINGS_FRAG = /* glsl */ `
precision highp float;
uniform vec3 uCol;
uniform vec3 uSunD;
varying vec2 vUv;
varying vec3 vW;
void main() {
	float r = vUv.x;
	float band = 0.55 + 0.25 * sin(r * 90.0) + 0.2 * sin(r * 230.0 + 1.3);
	band *= smoothstep(0.0, 0.04, r) * (1.0 - smoothstep(0.96, 1.0, r)) * (1.0 - 0.85 * smoothstep(0.6, 0.62, r) * (1.0 - smoothstep(0.66, 0.68, r)));
	gl_FragColor = vec4(uCol * band * 1.3, band * 0.85);
}`;

// streaks of hyperspace: stars rushing past
const HYPER_VERT = /* glsl */ `
attribute float end;
uniform float uT;
uniform float uK;     // 0 still stars .. 1 full speed
varying float vA;
void main() {
	vec3 p = position;
	float z = mod(p.z - uT * 9000.0 * uK - 100.0, 6000.0) - 6000.0;
	float len = 30.0 + 2600.0 * uK * uK;
	p.z = z + end * len;
	vA = smoothstep(-6000.0, -3000.0, z) * (0.35 + 0.65 * end) * (0.15 + 0.85 * uK);
	gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}`;
const HYPER_FRAG = /* glsl */ `
precision highp float;
varying float vA;
void main() { gl_FragColor = vec4(vec3(0.75, 0.85, 1.0) * vA * 2.0, vA); }`;

// the glow of re-entry around the ship
const PLASMA_FRAG = /* glsl */ `
precision highp float;
${NOISE3}
uniform float uI;
uniform float uT;
varying vec3 vN;
varying vec3 vW;
varying vec3 vL;
void main() {
	vec3 v = normalize(cameraPosition - vW);
	float fr = pow(1.0 - abs(dot(normalize(vN), v)), 3.0);
	float fl = fbm3(vL * 0.6 + vec3(0.0, 0.0, uT * 6.0));
	float tail = smoothstep(9.0, -5.0, vL.z);   // brightest at the nose, where the air is hit
	vec3 c = mix(vec3(1.0, 0.35, 0.08), vec3(1.0, 0.85, 0.6), fl) * fr * (0.6 + 0.8 * fl) * uI * 1.4 * tail;
	gl_FragColor = vec4(c, 1.0);
}`;
const PLASMA_VERT = /* glsl */ `
varying vec3 vN;
varying vec3 vW;
varying vec3 vL;
void main() {
	vN = normalize(mat3(modelMatrix) * normal);
	vL = position;
	vec4 w = modelMatrix * vec4(position, 1.0);
	vW = w.xyz;
	gl_Position = projectionMatrix * viewMatrix * w;
}`;

function globeUniforms(P) {
	const c = (k) => new THREE.Color(P.col[k]);
	const sea = +P.water > -1 ? THREE.MathUtils.clamp(0.5 + +P.water * 0.55, 0.2, 0.75) : -1;
	return {
		uSunD: { value: new THREE.Vector3(0, 1, 0) },
		uLow: { value: c('low') }, uHigh: { value: c('high') }, uRock: { value: c('rock') }, uSand: { value: c('sand') },
		uSnow: { value: c('snow') }, uWater: { value: c('water') }, uShal: { value: c('shal') }, uSkyH: { value: c('skyH') },
		uK: { value: new THREE.Vector4(sea, +P.gas, P.bare ? 1 : 0, +P.lava) },
		uK2: { value: new THREE.Vector4(+P.ice, +P.clouds * (+P.atm > 0.3 ? 1 : 0), Math.min(+P.atm, 1), Math.min(+P.snow * 0.45, 1.5)) },
		uSeed: { value: new THREE.Vector3(Math.random() * 50, Math.random() * 50, Math.random() * 50) },
		uT: { value: 0 },
		uRot: { value: new THREE.Matrix3() },
	};
}

export class Trip {
	constructor(renderer, P, planets) {
		this.r = renderer;
		this.P = P;
		this.planets = planets;
		this.phase = '';          // '', ascent, orbit, hyper, entry, descent
		this.t = 0;
		this.inSpace = false;
		this.scene = new THREE.Scene();
		this.camera = new THREE.PerspectiveCamera(55, 16 / 9, 1, 6e6);
		this.sky = makeSky();
		this.sky.scale.setScalar(5e6 * 0.9);
		this.scene.add(this.sky);
		this.sun = new THREE.DirectionalLight(0xffffff, 2.6);
		this.scene.add(this.sun, new THREE.AmbientLight(0x404650, 0.25));
		this.globes = [];
		this.hyper = this._hyper();
		this.camera.add(this.hyper);
		this.scene.add(this.camera);
		this.plasmaMat = new THREE.ShaderMaterial({ uniforms: { uI: { value: 0 }, uT: { value: 0 } }, vertexShader: PLASMA_VERT, fragmentShader: PLASMA_FRAG, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
		this.plasma = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 16).scale(4.6, 3.0, 11).translate(0, 0, -1.5), this.plasmaMat);
		this.plasma.frustumCulled = false;
		this.fade = document.getElementById('fade');
		this.target = null;
		this.rot = new THREE.Matrix3();
		this.spin = 0;
	}

	_hyper() {
		const n = 2500, p = [], e = [];
		for (let i = 0; i < n; i++) {
			const a = Math.random() * Math.PI * 2, r = 60 + Math.random() * 900;
			const x = Math.cos(a) * r, y = Math.sin(a) * r, z = -Math.random() * 6000;
			p.push(x, y, z, x, y, z);
			e.push(0, 1);
		}
		const g = new THREE.BufferGeometry();
		g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
		g.setAttribute('end', new THREE.Float32BufferAttribute(e, 1));
		const m = new THREE.ShaderMaterial({ uniforms: { uT: { value: 0 }, uK: { value: 0 } }, vertexShader: HYPER_VERT, fragmentShader: HYPER_FRAG, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
		const l = new THREE.LineSegments(g, m);
		l.frustumCulled = false;
		l.visible = false;
		return l;
	}

	_globe(P) {
		const u = globeUniforms(P);
		const g = new THREE.Mesh(new THREE.SphereGeometry(R, 160, 96), new THREE.ShaderMaterial({ uniforms: u, vertexShader: GLOBE_VERT, fragmentShader: GLOBE_FRAG }));
		g.frustumCulled = false;
		if (+P.atm > 0.1) {
			const halo = new THREE.Mesh(new THREE.SphereGeometry(R * 1.025, 96, 48), new THREE.ShaderMaterial({
				uniforms: { uSunD: u.uSunD, uSkyH: u.uSkyH, uAir: { value: Math.min(+P.atm, 1) } },
				vertexShader: GLOBE_VERT, fragmentShader: HALO_FRAG, side: THREE.BackSide, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
			}));
			halo.frustumCulled = false;
			g.add(halo);
		}
		if (+P.ring > 0.5) {
			const rg = new THREE.RingGeometry(R * 1.35, R * 2.3, 128, 1);
			// the ring's u runs from the inside to the outside edge
			const pos = rg.attributes.position, uv = rg.attributes.uv;
			for (let i = 0; i < pos.count; i++) uv.setX(i, (Math.hypot(pos.getX(i), pos.getY(i)) - R * 1.35) / (R * 0.95));
			const rm = new THREE.Mesh(rg, new THREE.ShaderMaterial({
				uniforms: { uCol: { value: new THREE.Color(P.col.sand) }, uSunD: u.uSunD },
				vertexShader: 'varying vec2 vUv; varying vec3 vW; void main(){ vUv = uv; vW = (modelMatrix * vec4(position,1.0)).xyz; gl_Position = projectionMatrix * viewMatrix * vec4(vW,1.0); }',
				fragmentShader: RINGS_FRAG, transparent: true, side: THREE.DoubleSide, depthWrite: false,
			}));
			rm.rotation.x = -Math.PI / 2 + 0.35;
			rm.frustumCulled = false;
			g.add(rm);
		}
		g.userData.u = u;
		return g;
	}

	// ---- the start of a voyage (from the menu, or flying up past 40 km)
	go(targetId, flight) {
		if (this.phase && this.phase !== 'orbit' && this.phase !== 'descent') return;
		this.plasmaMat.uniforms.uI.value = 0;
		this.target = targetId;
		if (this.phase === 'orbit') { this._toHyper(); return; }
		this.phase = 'ascent';
		this.t = 0;
		flight.ctl = { pitch: 0.75, speed: 900, vy: 0 };
	}

	// ---- the page starts on a new planet after a voyage
	arrive(flight) {
		this.phase = 'entry';
		this.t = 0;
		this.left = false;
		this._enterSpace(flight, true);
	}

	back(flight) {
		// from orbit back down to the same planet
		if (this.phase !== 'orbit') return;
		this._flash(() => {
			this._leaveSpace(flight);
			this._startDescent(flight);
		});
	}

	_flash(fn, white = false) {
		this.fade.style.background = white ? '#fff' : '#000';
		this.fade.style.opacity = 1;
		setTimeout(() => { fn(); this.fade.style.opacity = 0; }, 450);
	}

	_enterSpace(flight, arriving) {
		this.inSpace = true;
		this.globes.forEach((g) => this.scene.remove(g));
		this.globes = [];
		const g = this._globe(this.P);
		g.position.set(0, -R, 0);
		this.scene.add(g);
		this.globes.push(g);
		this.alt = arriving ? 260000 : 60000;
		this.vAlt = 0;
		this.spin = 0;
		this.shipPitch = arriving ? -0.25 : 0;
		this.saved = { body: ATMO_UNIFORMS.uBodyP.value.clone(), ring: ATMO_UNIFORMS.uRing.value, air: ATMO_UNIFORMS.uAir.value, dip: ATMO_UNIFORMS.uDip.value, aur: ATMO_UNIFORMS.uAurora.value };
		this.onSpace && this.onSpace(true);
	}

	_leaveSpace(flight) {
		this.inSpace = false;
		this.hyper.visible = false;
		const s = this.saved;
		if (s) { ATMO_UNIFORMS.uBodyP.value.copy(s.body); ATMO_UNIFORMS.uRing.value = s.ring; ATMO_UNIFORMS.uAurora.value = s.aur; }
		this.onSpace && this.onSpace(false);
	}

	_startDescent(flight) {
		this.phase = 'descent';
		this.t = 0;
		flight.pos.y = 40000;
		flight.pitch = -0.45;
		flight.speed = 1800;
		flight.ctl = { pitch: -0.4, speed: 1600, vy: -1500 };
	}

	_toHyper() {
		this.phase = 'hyper';
		this.t = 0;
		this.left = false;   // (it stays set after an arrival: without this the next voyage never left)
		this.hyper.visible = true;
	}

	// what to show over the planet: in orbit, the choice of what to do next
	ui() {
		return this.phase;
	}

	label() {
		return { ascent: 'Decollo · verso lo spazio', orbit: 'In orbita', hyper: 'Iperspazio', entry: 'Arrivo', descent: 'Discesa' }[this.phase] || '';
	}

	// one frame; returns true when the space scene must be drawn instead of the planet
	step(dt, flight) {
		this.t += dt;
		const ph = this.phase;
		if (ph === 'ascent') {
			// climb out of the air, faster and faster
			const k = ss(0, 6, this.t);
			flight.ctl.vy = 400 + 2600 * k;
			flight.ctl.speed = 700 + 1400 * k;
			if (flight.pos.y > 39000) {
				this._flash(() => {
					this._enterSpace(flight, false);
					this.phase = 'orbit';
					this.t = 0;
					flight.ctl = null;
					if (this.target) setTimeout(() => { if (this.phase === 'orbit') this._toHyper(); }, 3500);
				});
				this.phase = 'leaving';
			}
		} else if (ph === 'descent') {
			// down through the air: the plasma glows while the air is thick enough and the ship fast
			const alt = flight.alt;
			const k = ss(3000, 14000, alt);
			flight.ctl.vy = -(200 + 1500 * k);
			flight.ctl.pitch = -0.45 * k - 0.05;
			flight.ctl.speed = 300 + 1300 * k;
			const air = Math.min(+this.P.atm, 1);
			this.plasmaMat.uniforms.uI.value = air * ss(40000, 30000, flight.pos.y) * ss(9000, 18000, flight.pos.y) * ss(500, 1200, flight.speed);
			this.plasmaMat.uniforms.uT.value += dt;
			if (alt < 2600) {
				flight.ctl = null;
				flight.mode = 'auto';
				flight.throttle = 0.35;
				this.phase = '';
				this.plasmaMat.uniforms.uI.value = 0;
			}
		}
		if (!this.inSpace) return false;
		// ---- in space
		const sun = ATMO_UNIFORMS.uSun.value;
		ATMO_UNIFORMS.uBodyP.value.x = 0;
		ATMO_UNIFORMS.uRing.value = 0;
		ATMO_UNIFORMS.uAurora.value = 0;
		ATMO_UNIFORMS.uAir.value = 0;
		ATMO_UNIFORMS.uDip.value = 0;
		this.sun.position.copy(sun).multiplyScalar(1000);
		this.sun.color.setRGB(1, 0.98, 0.95);
		// the ground turns under the ship (that is the orbit)
		this.spin += dt * (ph === 'hyper' ? 0.0 : 0.012);
		this.rot.setFromMatrix4(new THREE.Matrix4().makeRotationX(this.spin));
		for (const g of this.globes) {
			const u = g.userData.u;
			u.uSunD.value.copy(sun);
			u.uT.value += dt;
			u.uRot.value.copy(this.rot);
		}
		let hk = 0;
		if (ph === 'orbit') {
			this.alt += (60000 - this.alt) * Math.min(dt * 0.5, 1);
		} else if (ph === 'hyper') {
			// speed up, the stars stretch, a flash; the new world rushes in
			hk = ss(0.5, 2.5, this.t) * (1 - ss(6.5, 7.5, this.t));
			this.globes[0].position.z = -hk * 0 + this.t * this.t * 60000;
			if (this.t > 7.0 && !this.left) {
				this.left = true;
				this._flash(() => { location.search = '?p=' + this.target + '&arrivo=1'; }, true);
			}
		} else if (ph === 'entry') {
			// arriving from far: down towards the planet, then into the air
			this.alt += (40000 - this.alt) * Math.min(dt * 0.45, 1);
			// down when the ground is ready (or after a while anyway: it keeps loading during the descent)
			if (this.t > 5.5 && (this.ready || this.t > 14) && !this.left) {
				this.left = true;
				this._flash(() => {
					this._leaveSpace(flight);
					this._startDescent(flight);
				});
			}
		}
		this.hyper.visible = hk > 0.01;
		this.hyper.material.uniforms.uK.value = hk;
		this.hyper.material.uniforms.uT.value += dt;
		this.ship.position.set(0, this.alt, 0);
		this.shipPitch = (this.shipPitch ?? 0) + ((ph === 'entry' ? -0.25 : 0.02) - (this.shipPitch ?? 0)) * Math.min(dt, 1);
		this.ship.rotation.set(this.shipPitch, 0, Math.sin(this.t * 0.5) * 0.06);
		// the camera behind the ship, a little above, looking past it
		const back = ph === 'hyper' ? 34 - hk * 10 : 30;
		this.camera.position.set(Math.sin(this.t * 0.07) * 6, this.alt + 8 + (ph === 'entry' ? 6 : 0), back);
		this.camera.lookAt(0, this.alt - 2 - (ph === 'entry' ? 8 : 0), -60);
		this.camera.updateMatrixWorld();
		ATMO_UNIFORMS.uCam.value.copy(this.camera.position);
		this.sky.position.copy(this.camera.position);
		return true;
	}
}
