// The weather (clear, cloudy, rain, snow, storms with lightning, dust storms) and the things met
// along the way: flocks of birds, lights in the dark, creatures in the clouds of the gas giants,
// the plumes of Io, the geysers of Europa and Enceladus, the dust devils of Mars, places to
// discover (monoliths, ruins, villages, outposts, wrecks) and other ships flying by.
// Spacetrip · ideato da Mario Spiezio.
import * as THREE from './three/three.module.js';
import { ATMO_UNIFORMS } from './atmosphere.js';
import { makeShip } from './ship.js';

const rnd = (a, b) => a + Math.random() * (b - a);
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const ss = (a, b, x) => { const t = Math.min(Math.max((x - a) / (b - a), 0), 1); return t * t * (3 - 2 * t); };
const LAYER_FX = 4;     // drawn after the sea and the ship, not in the shadows

// ------------------------------------------------------------------ rain, snow, dust
const PRECIP_VERT = /* glsl */ `
attribute vec4 aOff;      // place in the box (-0.5..0.5) and a random number
uniform vec3 uCamW;
uniform vec3 uFall;       // how the drops move in the air (m/s)
uniform vec3 uCamV;       // how the camera moves (m/s)
uniform float uT;
uniform float uBox;
uniform float uAmt;       // share of the drops shown
uniform float uWid;
uniform float uExp;       // "exposure": how long the streak is (s)
uniform float uWob;
uniform float uMaxL;     // longest streak (m): at high speed the drops would turn into long lines
varying float vA;
varying float vX;
void main() {
	vA = 0.0;
	vX = position.x * 2.0;
	if (aOff.w > uAmt) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
	vec3 p = aOff.xyz * uBox + uFall * (uT + aOff.w * 37.0);
	p.x += sin(uT * 1.7 + aOff.w * 40.0) * uWob;
	p.z += cos(uT * 1.3 + aOff.w * 30.0) * uWob;
	p = uCamW + mod(p - uCamW + uBox * 0.5, uBox) - uBox * 0.5;
	vec3 rel = uFall - uCamV;
	vec3 st = rel * uExp;
	float sl = length(st);
	if (sl > uMaxL) st *= uMaxL / sl;
	vec4 a = viewMatrix * vec4(p, 1.0);
	vec4 b = viewMatrix * vec4(p - st, 1.0);
	vec3 dir = b.xyz - a.xyz;
	float L = length(dir);
	dir = L > 1e-4 ? dir / L : vec3(0.0, 1.0, 0.0);
	vec3 side = normalize(cross(dir, normalize(a.xyz))) * uWid;
	vec3 q = mix(a.xyz, b.xyz, position.y + 0.5) + side * position.x;
	float dist = length(a.xyz);
	vA = smoothstep(0.6, 3.0, dist) * (1.0 - smoothstep(uBox * 0.3, uBox * 0.5, dist));
	gl_Position = projectionMatrix * vec4(q, 1.0);
}`;
const PRECIP_FRAG = /* glsl */ `
precision highp float;
uniform vec3 uCol;
uniform float uOp;
varying float vA;
varying float vX;
void main() {
	float a = vA * uOp * (1.0 - vX * vX);
	if (a < 0.003) discard;
	gl_FragColor = vec4(uCol, a);
}`;

class Precip {
	constructor(scene, n = 7000) {
		const g = new THREE.InstancedBufferGeometry();
		const base = new THREE.PlaneGeometry(1, 1);
		g.index = base.index;
		g.setAttribute('position', base.attributes.position);
		const off = new Float32Array(n * 4);
		for (let i = 0; i < n; i++) {
			off[i * 4] = Math.random() - 0.5;
			off[i * 4 + 1] = Math.random() - 0.5;
			off[i * 4 + 2] = Math.random() - 0.5;
			off[i * 4 + 3] = i / n;
		}
		g.setAttribute('aOff', new THREE.InstancedBufferAttribute(off, 4));
		g.instanceCount = n;
		this.mat = new THREE.ShaderMaterial({
			uniforms: {
				uCamW: { value: new THREE.Vector3() }, uFall: { value: new THREE.Vector3(0, -9, 0) }, uCamV: { value: new THREE.Vector3() },
				uT: { value: 0 }, uBox: { value: 70 }, uAmt: { value: 0 }, uWid: { value: 0.012 }, uExp: { value: 0.03 }, uWob: { value: 0 }, uMaxL: { value: 1.2 },
				uCol: { value: new THREE.Color(0.7, 0.75, 0.8) }, uOp: { value: 0.35 },
			},
			vertexShader: PRECIP_VERT, fragmentShader: PRECIP_FRAG,
			transparent: true, depthWrite: false, side: THREE.DoubleSide,
		});
		this.mesh = new THREE.Mesh(g, this.mat);
		this.mesh.frustumCulled = false;
		this.mesh.layers.set(LAYER_FX);
		scene.add(this.mesh);
	}
	set(kind, amt, speed = 0) {
		const u = this.mat.uniforms;
		// fast flight: single flakes or drops can no longer be seen, only a faint blur
		const fast = kind === 'pioggia' ? 1 - 0.75 * Math.min(Math.max((speed - 150) / 350, 0), 1) : 1 - 0.85 * Math.min(Math.max((speed - 60) / 240, 0), 1);
		amt *= fast;
		u.uAmt.value = amt;
		this.mesh.visible = amt > 0.002;
		if (kind === 'neve') {
			u.uFall.value.set(0.6, -1.3, 0.3); u.uWid.value = 0.035; u.uExp.value = 0.012; u.uWob.value = 0.6; u.uOp.value = 0.8; u.uBox.value = 55; u.uMaxL.value = 0.35;
		} else if (kind === 'metano') {
			// Titan: big drops falling slowly in the thick air
			u.uFall.value.set(0.3, -1.6, 0.2); u.uWid.value = 0.03; u.uExp.value = 0.06; u.uWob.value = 0.2; u.uOp.value = 0.4; u.uBox.value = 60; u.uMaxL.value = 0.8;
		} else if (kind === 'sabbia') {
			u.uFall.value.set(14, -0.4, 5); u.uWid.value = 0.02; u.uExp.value = 0.02; u.uWob.value = 1.5; u.uOp.value = 0.45; u.uBox.value = 60; u.uMaxL.value = 0.6;
		} else {
			u.uFall.value.set(1.2, -9.5, 0.6); u.uWid.value = 0.01; u.uExp.value = 0.035; u.uWob.value = 0; u.uOp.value = 0.32; u.uBox.value = 70; u.uMaxL.value = 1.4;
		}
	}
}

// ------------------------------------------------------------------ lightning
const BOLT_FRAG = /* glsl */ `
precision highp float;
uniform float uI;
varying float vS;
void main() {
	float a = (1.0 - vS * vS) * uI;
	gl_FragColor = vec4(vec3(3.2, 3.4, 4.2) * a, a);
}`;
const BOLT_VERT = /* glsl */ `
attribute float side;
varying float vS;
void main() { vS = side; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;

function boltGeometry(top, bottom, camPos) {
	// a jagged line with a few branches, as ribbons facing the camera
	const pos = [], sd = [], idx = [];
	const ribbon = (pts, w) => {
		for (let i = 0; i < pts.length; i++) {
			const p = pts[i];
			const t = pts[Math.min(i + 1, pts.length - 1)].clone().sub(pts[Math.max(i - 1, 0)]).normalize();
			const v = camPos.clone().sub(p).normalize();
			const s = new THREE.Vector3().crossVectors(t, v).normalize().multiplyScalar(w * (1 - 0.5 * i / pts.length));
			const b = pos.length / 3;
			pos.push(p.x - s.x, p.y - s.y, p.z - s.z, p.x + s.x, p.y + s.y, p.z + s.z);
			sd.push(-1, 1);
			if (i > 0) idx.push(b - 2, b - 1, b, b - 1, b + 1, b);
		}
	};
	const path = (a, b, n, jag) => {
		const pts = [a.clone()];
		for (let i = 1; i < n; i++) {
			const p = a.clone().lerp(b, i / n);
			p.x += rnd(-jag, jag); p.z += rnd(-jag, jag); p.y += rnd(-jag, jag) * 0.3;
			pts.push(p);
		}
		pts.push(b.clone());
		return pts;
	};
	const main = path(top, bottom, 22, (top.y - bottom.y) * 0.035);
	const w = Math.max(camPos.distanceTo(bottom) * 0.0016, 1.2);
	ribbon(main, w);
	for (let k = 0; k < 3; k++) {
		const i = 3 + Math.floor(Math.random() * 12);
		const a = main[i];
		const b = a.clone().add(new THREE.Vector3(rnd(-1, 1) * 300, -rnd(200, 500), rnd(-1, 1) * 300));
		ribbon(path(a, b, 8, 60), w * 0.5);
	}
	const g = new THREE.BufferGeometry();
	g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
	g.setAttribute('side', new THREE.Float32BufferAttribute(sd, 1));
	g.setIndex(idx);
	return g;
}

// ------------------------------------------------------------------ flocks and living lights
const BIRD_VERT = /* glsl */ `
attribute float flap;
uniform float uT;
varying float vF;
void main() {
	vec3 p = position;
	float ph = instanceMatrix[3].x * 0.37 + instanceMatrix[3].z * 0.21;
	p.y += flap * abs(p.x) * sin(uT * 9.0 + ph) * 0.55;
	vF = flap;
	gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(p, 1.0);
}`;
const BIRD_FRAG = /* glsl */ `
precision highp float;
uniform vec3 uCol;
uniform float uGlow;
uniform vec3 uSkyL;
void main() { gl_FragColor = vec4(uCol * (uSkyL + uGlow * 2.0), 1.0); }`;

function birdGeometry() {
	// a body and two swept wings; "flap" says how much a vertex moves with the wing beat
	const p = [0, 0, -0.6, 0, 0.08, 0.5, 0, -0.06, 0.5,
		0, 0.02, 0.1, -1.6, 0, -0.25, 0, 0.02, -0.35,
		0, 0.02, 0.1, 0, 0.02, -0.35, 1.6, 0, -0.25];
	const f = [0, 0, 0, 0, 1, 0, 0, 0, 1];
	const g = new THREE.BufferGeometry();
	g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
	g.setAttribute('flap', new THREE.Float32BufferAttribute(f, 1));
	return g;
}

const GLOW_VERT = /* glsl */ `
attribute vec4 aP;     // per particle: a, b, c, phase (their meaning depends on the kind)
uniform float uT;
uniform float uKind;   // 0 lights, 1 plume, 2 geyser, 3 dust devil
uniform float uSize;
uniform float uS;      // size of the whole thing (m)
varying float vA;
void main() {
	vec3 p;
	float a = 1.0;
	if (uKind < 0.5) {
		// lights drifting slowly, each on its own small loop
		p = vec3(aP.x, aP.y, aP.z) * uS + vec3(sin(uT * 0.7 + aP.w * 20.0), sin(uT * 0.5 + aP.w * 13.0) * 0.5, cos(uT * 0.6 + aP.w * 17.0)) * 6.0;
		a = 0.6 + 0.4 * sin(uT * 3.0 + aP.w * 50.0);
	} else if (uKind < 1.5) {
		// Io: gas thrown up hundreds of metres, falling back in an umbrella
		float T = 2.0 * aP.z / 0.7;
		float tau = mod(uT * 0.11 + aP.w, 1.0) * T;
		float r = aP.y * tau;
		p = vec3(cos(aP.x) * r, aP.z * tau - 0.35 * tau * tau, sin(aP.x) * r) * uS;
		a = smoothstep(0.0, 0.05, tau / T) * (1.0 - smoothstep(0.75, 1.0, tau / T));
	} else if (uKind < 2.5) {
		// geyser: a thin jet straight up, spreading as it rises
		float tau = mod(uT * 0.3 + aP.w, 1.0);
		float h = aP.z * tau * 1.6;
		p = vec3(cos(aP.x) * aP.y * h * 0.25, h, sin(aP.x) * aP.y * h * 0.25) * uS;
		a = (1.0 - tau) * smoothstep(0.0, 0.05, tau);
	} else {
		// dust devil: dust turning round a column that leans and wanders
		float tau = mod(uT * 0.12 + aP.w, 1.0);
		float h = tau * aP.z;
		float rr = (0.12 + h * 0.18) * aP.y;
		float an = aP.x + uT * (2.5 - h * 0.5);
		p = vec3(cos(an) * rr + sin(h * 1.3 + uT * 0.4) * h * 0.08, h, sin(an) * rr) * uS;
		a = (1.0 - tau) * smoothstep(0.0, 0.1, tau) * 0.8;
	}
	vec4 mv = viewMatrix * modelMatrix * vec4(p, 1.0);
	vA = a;
	gl_Position = projectionMatrix * mv;
	gl_PointSize = clamp(uSize * 800.0 / max(-mv.z, 1.0), 1.0, 64.0);
}`;
const GLOW_FRAG = /* glsl */ `
precision highp float;
uniform vec3 uCol;
uniform float uAdd;
varying float vA;
void main() {
	vec2 q = gl_PointCoord * 2.0 - 1.0;
	float r = dot(q, q);
	if (r > 1.0) discard;
	float a = vA * (1.0 - r) * (1.0 - r);
	gl_FragColor = vec4(uCol * (uAdd > 0.5 ? a : 1.0), uAdd > 0.5 ? a : a * 0.55);
}`;

function glowPoints(n, init, kind, col, add, size, S) {
	const g = new THREE.BufferGeometry();
	const a = new Float32Array(n * 4);
	for (let i = 0; i < n; i++) init(a, i);
	g.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(n * 3), 3));
	g.setAttribute('aP', new THREE.Float32BufferAttribute(a, 4));
	const m = new THREE.ShaderMaterial({
		uniforms: { uT: { value: 0 }, uKind: { value: kind }, uSize: { value: size }, uS: { value: S }, uCol: { value: col }, uAdd: { value: add ? 1 : 0 } },
		vertexShader: GLOW_VERT, fragmentShader: GLOW_FRAG, transparent: true, depthWrite: false,
		blending: add ? THREE.AdditiveBlending : THREE.NormalBlending,
	});
	const pts = new THREE.Points(g, m);
	pts.frustumCulled = false;
	pts.layers.set(LAYER_FX);
	return pts;
}

// ------------------------------------------------------------------ herds on the ground
const HERD_VERT = /* glsl */ `
attribute float leg;     // 0 body, ±1 front legs, ±2 back legs (sign: side)
uniform float uT;
varying vec3 vN;
void main() {
	vec3 p = position;
	float ph = instanceMatrix[3].x * 0.31 + instanceMatrix[3].z * 0.17;
	if (abs(leg) > 0.5) {
		// legs swing in pairs (a walk), from the hip
		float s = sin(uT * 5.0 + ph + (abs(leg) > 1.5 ? 3.1416 : 0.0) + (leg > 0.0 ? 0.0 : 3.1416));
		p.z += s * 0.25 * (1.0 - clamp(p.y / 0.9, 0.0, 1.0));
	} else {
		p.y += abs(sin(uT * 5.0 + ph)) * 0.04;
	}
	vN = normalize(mat3(modelMatrix * instanceMatrix) * normal);
	gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(p, 1.0);
}`;
const HERD_FRAG = /* glsl */ `
precision highp float;
uniform vec3 uCol;
uniform vec3 uSunD;
uniform vec3 uSunC;
uniform vec3 uSky;
uniform float uGlow;
varying vec3 vN;
void main() {
	vec3 n = normalize(vN);
	vec3 c = uCol * (uSunC * max(dot(n, uSunD), 0.0) * 2.2 + uSky * (0.6 + 0.4 * n.y)) + uCol * uGlow;
	gl_FragColor = vec4(c, 1.0);
}`;

function herdGeometry(tall) {
	// a simple four-legged animal: body, neck and head, four legs ("leg" says which)
	const parts = [];
	const box = (w, h, d, x, y, z, leg) => {
		const g = new THREE.BoxGeometry(w, h, d);
		g.translate(x, y, z);
		const n = g.attributes.position.count;
		g.setAttribute('leg', new THREE.Float32BufferAttribute(new Array(n).fill(leg), 1));
		parts.push(g);
	};
	const L = tall ? 1.5 : 1.0;
	box(0.8, 0.7, 1.9, 0, 0.9 * L + 0.35, 0, 0);
	box(0.32, 0.6, 0.35, 0, 1.25 * L + 0.4, -0.95, 0);
	box(0.36, 0.34, 0.6, 0, 1.45 * L + 0.55, -1.2, 0);
	for (const [x, z, l] of [[-0.28, -0.7, -1], [0.28, -0.7, 1], [-0.28, 0.7, -2], [0.28, 0.7, 2]]) box(0.18, 0.9 * L, 0.2, x, 0.45 * L, z, l);
	// merge
	const pos = [], nor = [], leg = [], idx = [];
	for (const g of parts) {
		const b = pos.length / 3;
		pos.push(...g.attributes.position.array);
		nor.push(...g.attributes.normal.array);
		leg.push(...g.attributes.leg.array);
		for (const i of g.index.array) idx.push(i + b);
	}
	const g = new THREE.BufferGeometry();
	g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
	g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
	g.setAttribute('leg', new THREE.Float32BufferAttribute(leg, 1));
	g.setIndex(idx);
	return g;
}

const HERDS = {
	verde: { col: '#5a3f2a', name: 'Una mandria al pascolo' }, terra: { col: '#4e3826', name: 'Una mandria al pascolo' },
	monti: { col: '#8a7f70', name: 'Un gregge di capre di montagna' }, oceano: { col: '#9a7b55', name: 'Un branco lungo la costa' },
	deserto: { col: '#c09462', name: 'Una carovana di animali del deserto', tall: true },
	alieno: { col: '#3fb6e8', name: 'Creature luminose in cammino', tall: true, glow: 0.5 },
};

// ------------------------------------------------------------------ places to discover
const POI_NAMES = {
	0: ['Un monolito solitario', 'Un monolito nero piantato nel terreno', 'Una stele di pietra levigata'],
	1: ['Le rovine di un antico tempio', 'Colonne di una civiltà scomparsa', 'Un cerchio di pietre spezzate'],
	2: ['Una piramide a gradoni', 'Una piramide dimenticata', 'Un antico tempio a gradoni'],
	3: ['Un anello di pietra di origine ignota', 'Un portale semisepolto', 'Un arco circolare antichissimo'],
	4: ['Un insediamento abitato', 'Una piccola base abitata'],
	5: ["Il relitto di un'antica astronave", 'Uno scafo spezzato e arrugginito'],
	7: ['Una sonda abbandonata'], 8: ['Un rover solitario'],
	9: ['Un villaggio di cupole', 'Un piccolo villaggio alieno', 'Un villaggio di capanne'],
	10: ['Un avamposto di ricerca', 'Una stazione scientifica isolata', 'Un piccolo avamposto riparato dal vento'],
};

function std(c, o = {}) { return new THREE.MeshStandardMaterial({ color: c, roughness: o.r ?? 0.85, metalness: o.m ?? 0, emissive: o.e ?? 0x000000, emissiveIntensity: o.ei ?? 1 }); }

function buildPoi(t, P) {
	const g = new THREE.Group();
	const add = (geo, mat, x, y, z, rx = 0, ry = 0, rz = 0) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.rotation.set(rx, ry, rz); g.add(m); return m; };
	const stone = std(new THREE.Color(P.col.rock).lerp(new THREE.Color('#b8ad9a'), 0.4));
	const dark = std(0x0a0a0c, { r: 0.25, m: 0.2 });
	const metal = std(0x9aa3ad, { r: 0.4, m: 0.7 });
	const lamp = std(0xff3020, { e: 0xff2a14, ei: 4 });
	switch (t) {
		case 0: add(new THREE.BoxGeometry(4, 18, 1.2), dark, 0, 9, 0, 0.04, 0, 0.03); break;
		case 1:
			for (let k = 0; k < 9; k++) {
				const a = k / 9 * Math.PI * 2, h = rnd(3, 12);
				add(new THREE.CylinderGeometry(1.1, 1.3, h, 10), stone, Math.cos(a) * 16, h / 2, Math.sin(a) * 16, rnd(-0.08, 0.08), 0, rnd(-0.08, 0.08));
			}
			add(new THREE.BoxGeometry(14, 1.4, 3), stone, 3, 0.7, 4, 0, 0.6, 0.15);
			break;
		case 2:
			for (let k = 0; k < 6; k++) add(new THREE.BoxGeometry(48 - k * 8, 5, 48 - k * 8), stone, 0, 2.5 + k * 5, 0);
			add(new THREE.BoxGeometry(6, 5, 4), dark, 0, 2.5, 24.5);
			break;
		case 3: add(new THREE.TorusGeometry(16, 2.4, 10, 40), stone, 0, 9, 0, 0, rnd(0, 3), 0.1); break;
		case 4: case 10: {
			for (let k = 0; k < (t === 4 ? 4 : 2); k++) add(new THREE.CylinderGeometry(4.5, 4.5, 3.2, 16), metal, k * 11 - 5, 1.6, rnd(-4, 4));
			add(new THREE.SphereGeometry(5, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), std(0xdfe5ea, { r: 0.5 }), 6, 0, -10);
			add(new THREE.CylinderGeometry(0.18, 0.3, 14, 6), metal, -9, 7, 6);
			add(new THREE.SphereGeometry(0.5, 8, 6), lamp, -9, 14.3, 6).userData.blink = true;
			break;
		}
		case 5: {
			const hull = std(0x5a4a3e, { r: 0.7, m: 0.5 });
			add(new THREE.CylinderGeometry(3.5, 5, 34, 12), hull, 0, 3, 0, 1.45, 0, 0.2);
			add(new THREE.BoxGeometry(22, 0.8, 7), hull, 3, 2, 4, 0.3, 0.2, 0.25);
			add(new THREE.ConeGeometry(3.5, 9, 12), hull, -1, 2.2, -20, -1.6, 0, 0.2);
			break;
		}
		case 7: {
			add(new THREE.BoxGeometry(2.4, 2, 2.4), metal, 0, 2, 0);
			add(new THREE.CylinderGeometry(3.2, 3.2, 0.15, 20), metal, 0, 4.2, 0, 0.5, 0, 0);
			for (let k = 0; k < 4; k++) add(new THREE.CylinderGeometry(0.08, 0.08, 3, 5), metal, Math.cos(k * 1.57) * 1.6, 0.9, Math.sin(k * 1.57) * 1.6, Math.sin(k * 1.57) * 0.5, 0, -Math.cos(k * 1.57) * 0.5);
			add(new THREE.SphereGeometry(0.25, 8, 6), lamp, 0, 3.3, 0).userData.blink = true;
			break;
		}
		case 8: {
			add(new THREE.BoxGeometry(2.6, 0.9, 3.6), std(0xd8d4cc, { r: 0.6 }), 0, 1.5, 0);
			for (let k = 0; k < 6; k++) add(new THREE.CylinderGeometry(0.45, 0.45, 0.4, 12), dark, (k % 2 ? 1.5 : -1.5), 0.45, (Math.floor(k / 2) - 1) * 1.4, 0, 0, Math.PI / 2);
			add(new THREE.CylinderGeometry(0.08, 0.08, 1.8, 5), metal, 0.6, 2.8, 1.2);
			add(new THREE.BoxGeometry(0.7, 0.4, 0.4), metal, 0.6, 3.7, 1.2);
			break;
		}
		case 9: {
			const wall = std(new THREE.Color(P.col.sand).lerp(new THREE.Color('#d9cbb0'), 0.5));
			const roof = std(new THREE.Color(P.col.high).multiplyScalar(0.7));
			for (let k = 0; k < 9; k++) {
				const a = k / 9 * Math.PI * 2 + rnd(-0.2, 0.2), r = rnd(10, 26);
				const x = Math.cos(a) * r, z = Math.sin(a) * r;
				if (P.id === 'alieno') {
					add(new THREE.CylinderGeometry(0.8, 1.2, 9, 8), wall, x, 4.5, z);
					add(new THREE.SphereGeometry(4, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2), std(0x30d8c8, { e: 0x1a8a80, ei: 0.8 }), x, 8.5, z);
				} else {
					add(new THREE.CylinderGeometry(3.2, 3.2, 3.2, 10), wall, x, 1.6, z);
					add(new THREE.ConeGeometry(4, 3.4, 10), roof, x, 4.9, z);
				}
			}
			break;
		}
	}
	g.traverse((o) => { o.layers.set(3); });
	return g;
}

// ------------------------------------------------------------------ the whole
export class World {
	constructor(scene, P, H, clouds, wl) {
		this.scene = scene;
		this.P = P;
		this.H = H;
		this.clouds = clouds;
		this.wl = wl;
		this.t = 0;
		this.label = '';
		// the weather the planet can have
		const air = +P.atm > 0.3 && +P.gas < 0.5;
		this.kinds = ['sereno'];
		if (air && +P.clouds > 0.05 && P.id !== 'venere') this.kinds.push('nuvoloso', +P.ice > 0.5 ? 'neve' : 'pioggia', 'temporale');
		if (air && +P.ice > 0.5) this.kinds.push('neve');
		if ((P.id === 'marte' || P.id === 'deserto')) this.kinds.push('tempesta di sabbia');
		if (P.id === 'venere') this.kinds.push('fulmini tra le nubi');
		if (P.id === 'titano') this.kinds.push('pioggia di metano');
		if (+P.gas > 0.5) this.kinds.push('temporale');
		this.mode = 'automatico';
		this.state = 'sereno';
		this.stateT = rnd(40, 90);
		this.cur = { cov: Math.min(+P.clouds, 0.38), rain: 0, storm: 0, dust: 0 };
		this.base = null;          // the planet's own colours and haze, set from outside each frame
		this.precip = new Precip(scene);
		// lightning
		this.boltMat = new THREE.ShaderMaterial({ uniforms: { uI: { value: 0 } }, vertexShader: BOLT_VERT, fragmentShader: BOLT_FRAG, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
		this.bolt = null;
		this.boltT = 0;
		this.nextBolt = rnd(4, 10);
		this.flash = 0;
		this.thunder = [];           // { at, dist } for the sounds
		// living things
		this.flock = null;
		this.flockT = rnd(15, 35);
		this.birdMat = new THREE.ShaderMaterial({ uniforms: { uT: { value: 0 }, uCol: { value: new THREE.Color(P.bird || '#222') }, uGlow: { value: 0 }, uSkyL: { value: new THREE.Color(1, 1, 1) } }, vertexShader: BIRD_VERT, fragmentShader: BIRD_FRAG, side: THREE.DoubleSide });
		this.birds = new THREE.InstancedMesh(birdGeometry(), this.birdMat, 40);
		this.birds.count = 0;
		this.birds.frustumCulled = false;
		this.birds.layers.set(3);
		scene.add(this.birds);
		this.fx = null;
		// places
		this.poi = null;
		this.poiT = rnd(25, 50);
		this.poiHist = [];
		// herds walking on the ground
		this.herd = null;
		this.herdT = rnd(20, 45);
		const hk = HERDS[P.id];
		if (hk) {
			this.herdMat = new THREE.ShaderMaterial({
				uniforms: { uT: { value: 0 }, uCol: { value: new THREE.Color(hk.col) }, uSunD: ATMO_UNIFORMS.uSun, uSunC: ATMO_UNIFORMS.uSunCol, uSky: { value: new THREE.Color() }, uGlow: { value: hk.glow || 0 } },
				vertexShader: HERD_VERT, fragmentShader: HERD_FRAG,
			});
			this.herdMesh = new THREE.InstancedMesh(herdGeometry(hk.tall), this.herdMat, 30);
			this.herdMesh.count = 0;
			this.herdMesh.frustumCulled = false;
			this.herdMesh.layers.set(3);
			scene.add(this.herdMesh);
		}
		// other ships
		this.traffic = null;
		this.trafficT = rnd(60, 120);
		this._m = new THREE.Matrix4();
		this._q = new THREE.Quaternion();
		this._v = new THREE.Vector3();
	}

	setMode(m) { this.mode = m; if (m !== 'automatico') { this.state = m; this.stateT = 1e9; } else this.stateT = rnd(30, 60); }

	// the targets of each kind of weather
	_target(s) {
		const c0 = Math.min(+this.P.clouds, 0.38);
		switch (s) {
			case 'nuvoloso': return { cov: Math.min(c0 + 0.25, 0.62), rain: 0, storm: 0.2, dust: 0 };
			case 'pioggia': return { cov: 0.74, rain: 0.7, storm: 0.5, dust: 0 };
			case 'neve': return { cov: 0.7, rain: 0.8, storm: 0.35, dust: 0 };
			case 'temporale': return { cov: 0.85, rain: 1, storm: 1, dust: 0 };
			case 'tempesta di sabbia': return { cov: c0 * 0.5, rain: 0.8, storm: 0, dust: 1 };
			case 'fulmini tra le nubi': return { cov: c0, rain: 0, storm: 1, dust: 0 };
			case 'pioggia di metano': return { cov: c0, rain: 0.7, storm: 0.15, dust: 0 };
			default: return { cov: c0 * 0.7, rain: 0, storm: 0, dust: 0 };
		}
	}

	update(dt, flight, camera, origin, H) {
		this.t += dt;
		const P = this.P;
		// ---- the weather changes now and then
		if (this.mode === 'automatico' && (this.stateT -= dt) <= 0) {
			const w = this.kinds.map((k) => (k === 'sereno' ? 3 : k === 'nuvoloso' ? 2.5 : k === 'temporale' ? 1 : 1.4));
			let r = Math.random() * w.reduce((a, b) => a + b, 0), i = 0;
			while (r > w[i] && i < w.length - 1) r -= w[i++];
			this.state = this.kinds[i];
			this.stateT = rnd(70, 160);
		}
		const tg = this._target(this.state);
		const k = Math.min(dt / 18, 1);
		for (const key of ['cov', 'rain', 'storm', 'dust']) this.cur[key] += (tg[key] - this.cur[key]) * k;
		const w = this.cur;
		this.clouds.setWeather(w.cov, w.storm);
		const kind = this.state === 'pioggia di metano' ? 'metano' : this.state === 'neve' || (this.state !== 'tempesta di sabbia' && +P.ice > 0.5) ? 'neve' : this.state === 'tempesta di sabbia' ? 'sabbia' : 'pioggia';
		// rain only under the clouds; snow and dust everywhere near the ground
		const camY = camera.position.y;
		const under = kind === 'pioggia' && this.clouds.on ? 1 - ss(1300, 1700, camY) : 1 - ss(2500, 4000, camY - this.wl);
		this.precip.set(kind, (+P.gas > 0.5 ? 0 : w.rain) * under, flight.speed);
		const u = this.precip.mat.uniforms;
		u.uCamW.value.copy(camera.position);
		u.uCamV.value.copy(flight.fwd).multiplyScalar(flight.speed);
		u.uT.value = this.t;
		const sky = ATMO_UNIFORMS;
		if (kind === 'neve') u.uCol.value.setRGB(1, 1, 1).multiplyScalar(0.3 + 0.7 * Math.min(sky.uSunCol.value.r + 0.3, 1));
		else if (kind === 'sabbia') u.uCol.value.set(P.col.sand).multiplyScalar(0.7);
		else if (kind === 'metano') u.uCol.value.set(P.col.skyH).multiplyScalar(0.5);
		else u.uCol.value.copy(sky.uSkyH.value).multiplyScalar(0.6).addScalar(0.08);
		// ---- the sky, the light and the haze follow the weather
		if (this.base) {
			const b = this.base;
			const over = ss(0.45, 0.85, w.cov);
			sky.uSunCol.value.copy(b.sun).multiplyScalar(1 - 0.6 * over - 0.3 * w.dust);
			const grey = (c) => { const l = c.r * 0.3 + c.g * 0.55 + c.b * 0.15; return new THREE.Color(l, l, l); };
			sky.uSkyZ.value.copy(b.skyZ).lerp(grey(b.skyZ).multiplyScalar(0.85), over * 0.75).multiplyScalar(1 - 0.35 * w.storm);
			sky.uSkyH.value.copy(b.skyH).lerp(grey(b.skyH).multiplyScalar(0.8), over * 0.7).multiplyScalar(1 - 0.3 * w.storm);
			if (w.dust > 0.01) {
				const dc = new THREE.Color(P.col.sand).multiplyScalar(0.8);
				sky.uSkyH.value.lerp(dc, w.dust * 0.7);
				sky.uSkyZ.value.lerp(dc.clone().multiplyScalar(0.7), w.dust * 0.5);
			}
			sky.uFogD.value = b.fog * (1 + 2.2 * w.rain * (kind === 'sabbia' ? 0 : 1) + 6 * w.dust);
			if (P.id === 'venere') sky.uSunCol.value.copy(b.sun);
			// a flash of lightning lights up the whole sky for a moment
			if (this.flash > 0.01) {
				const f = 1 + this.flash * 5;
				sky.uSkyZ.value.multiplyScalar(f);
				sky.uSkyH.value.multiplyScalar(f);
			}
		}
		// ---- lightning in storms (and in the gas giants)
		this.flash = Math.max(this.flash - dt * 7, 0);
		if (this.bolt) {
			this.boltT += dt;
			const fl = this.boltT < 0.08 ? 1 : this.boltT < 0.14 ? 0.25 : this.boltT < 0.22 ? 0.9 : Math.max(0, 1 - (this.boltT - 0.22) * 4);
			this.boltMat.uniforms.uI.value = fl;
			if (this.boltT > 0.5) { this.scene.remove(this.bolt); this.bolt.geometry.dispose(); this.bolt = null; }
		}
		if (w.storm > 0.75 && (this.nextBolt -= dt) <= 0) {
			this.nextBolt = rnd(3, 11);
			const a = rnd(0, Math.PI * 2), d = rnd(1500, 9000);
			const x = camera.position.x + Math.cos(a) * d, z = camera.position.z + Math.sin(a) * d;
			const g = +P.gas > 0.5 ? camera.position.y - rnd(300, 900) : Math.max(H.h(x + origin.x, z + origin.y, 5), this.wl);
			const inCloud = +P.gas > 0.5 || P.id === 'venere';
			const gy = P.id === 'venere' ? camera.position.y + rnd(1500, 3500) : g;
			const top = new THREE.Vector3(x, inCloud ? gy + 700 : 1550, z), bottom = new THREE.Vector3(x + rnd(-200, 200), gy, z + rnd(-200, 200));
			if (this.bolt) { this.scene.remove(this.bolt); this.bolt.geometry.dispose(); }
			this.bolt = new THREE.Mesh(boltGeometry(top, bottom, camera.position), this.boltMat);
			this.bolt.frustumCulled = false;
			this.bolt.layers.set(LAYER_FX);
			this.scene.add(this.bolt);
			this.boltT = 0;
			this.flash = Math.min(1, 2500 / d);
			this.thunder.push({ at: this.t + d / 340, dist: d });
		}
		// ---- flocks, lights in the dark, creatures, plumes and geysers
		const day = ss(-0.12, 0.18, sky.uSun.value.y);
		this.birdMat.uniforms.uT.value = this.t;
		this.birdMat.uniforms.uSkyL.value.copy(sky.uSkyH.value).multiplyScalar(0.5).add(sky.uSunCol.value.clone().multiplyScalar(0.3));
		if (!this.flock && !this.fx && (this.flockT -= dt) <= 0) this._spawnLife(flight, origin, H, day);
		if (this.flock) this._stepFlock(dt, flight, origin);
		if (this.fx) {
			this.fx.pts.material.uniforms.uT.value = this.t;
			if (this.fx.v) { this.fx.pos.addScaledVector(this.fx.v, dt); this.fx.pos.y = this.fx.fixY ?? H.h(this.fx.pos.x, this.fx.pos.z, 6); }
			this.fx.pts.position.set(this.fx.pos.x - origin.x, this.fx.pos.y, this.fx.pos.z - origin.y);
			const d = Math.hypot(this.fx.pos.x - flight.pos.x, this.fx.pos.z - flight.pos.z);
			const behind = this._v.set(this.fx.pos.x - flight.pos.x, 0, this.fx.pos.z - flight.pos.z).dot(flight.fwd) < 0;
			if (d > 9000 || (behind && d > 3000)) { this.scene.remove(this.fx.pts); this.fx = null; this.flockT = rnd(40, 80); }
			else if (d < 5000) this.label = this.fx.name;
		}
		// ---- herds
		if (this.herdMesh) {
			this.herdMat.uniforms.uT.value = this.t;
			this.herdMat.uniforms.uSky.value.copy(sky.uSkyH.value).multiplyScalar(0.45);
			if (!this.herd && (this.herdT -= dt) <= 0) this._spawnHerd(flight, H);
			if (this.herd) this._stepHerd(dt, flight, origin, H);
		}
		// ---- places to discover
		if (!this.poi && (this.poiT -= dt) <= 0) this._spawnPoi(flight, H);
		if (this.poi) {
			const p = this.poi;
			p.g.position.set(p.pos.x - origin.x, p.pos.y, p.pos.z - origin.y);
			p.g.traverse((o) => { if (o.userData.blink) o.visible = (this.t % 1.4) < 0.25; });
			const d = Math.hypot(p.pos.x - flight.pos.x, p.pos.z - flight.pos.z);
			const behind = this._v.set(p.pos.x - flight.pos.x, 0, p.pos.z - flight.pos.z).dot(flight.fwd) < 0;
			if (d > 8000 || (behind && d > 2500)) { this.scene.remove(p.g); this.poi = null; this.poiT = rnd(50, 110); }
			else if (d < 2500) this.label = p.name;
		}
		// ---- another ship flying alongside for a while
		if (!this.traffic && (this.trafficT -= dt) <= 0 && +P.real < 0.5) this._spawnTraffic(flight);
		if (this.traffic) this._stepTraffic(dt, flight, origin, H);
	}

	_spawnLife(flight, origin, H, day) {
		const P = this.P;
		const fx = P.fx;
		const ahead = flight.fwd.clone().setY(0).normalize();
		const side = new THREE.Vector3(-ahead.z, 0, ahead.x);
		if (P.bare) {
			if (!fx || (fx === 'devil' && day < 0.3)) { this.flockT = 1e9; return; }
			const D = flight.speed * 9 + 900;
			const c = flight.pos.clone().addScaledVector(ahead, D).addScaledVector(side, (Math.random() < 0.5 ? -1 : 1) * rnd(200, 450));
			c.y = H.h(c.x, c.z, 6);
			const kindN = fx === 'plume' ? 1 : fx === 'geyser' ? 2 : 3;
			const n = fx === 'plume' ? 900 : fx === 'geyser' ? 600 : 500;
			const S = fx === 'plume' ? 40 : fx === 'geyser' ? 40 : 40;
			const col = fx === 'plume' ? new THREE.Color(0.55, 0.62, 0.8) : fx === 'geyser' ? new THREE.Color(0.7, 0.75, 0.82) : new THREE.Color(P.col.sand).multiplyScalar(0.6);
			const pts = glowPoints(n, (a, i) => {
				a[i * 4] = rnd(0, Math.PI * 2);
				a[i * 4 + 1] = fx === 'plume' ? rnd(0.15, 0.95) : rnd(0.2, 1.0);
				a[i * 4 + 2] = fx === 'plume' ? rnd(2.6, 3.4) : fx === 'geyser' ? rnd(3.5, 5.5) : rnd(1.5, 9.0);
				a[i * 4 + 3] = Math.random();
			}, kindN, col, fx !== 'devil', fx === 'plume' ? 7 : fx === 'geyser' ? 5 : 3.5, S);
			this.scene.add(pts);
			const a = rnd(0, Math.PI * 2);
			this.fx = { pts, pos: c, name: { plume: 'Un pennacchio di ghiaccio', geyser: 'Un geyser in eruzione', devil: 'Un diavolo di polvere' }[fx], v: fx === 'devil' ? new THREE.Vector3(Math.sin(a) * 24, 0, Math.cos(a) * 24) : null };
			return;
		}
		const type = +P.gas > 0.5 ? 'jelly' : day < 0.35 ? 'wisp' : 'bird';
		const D = flight.speed * 9 + 640;
		const c = flight.pos.clone().addScaledVector(ahead, D).addScaledVector(side, rnd(-360, 360));
		c.y = Math.max(H.h(c.x, c.z, 6), this.wl) + rnd(60, 140) * (type === 'jelly' ? 1.5 : 1);
		if (+P.gas > 0.5) c.y = flight.pos.y + rnd(-80, 80);
		const heading = Math.atan2(ahead.x, ahead.z) + (Math.random() < 0.5 ? 1 : -1) * rnd(1.1, 2.0);
		if (type === 'bird') {
			const n = Math.floor(rnd(12, 26));
			const big = +P.big > 0.5 ? 1.7 : 1;
			this.flock = { type, c, v: new THREE.Vector3(Math.sin(heading), 0, Math.cos(heading)).multiplyScalar(14), n, big,
				m: Array.from({ length: n }, () => ({ o: new THREE.Vector3(rnd(-1, 1) * 40, rnd(-0.3, 0.3) * 20, rnd(-1, 1) * 40), ph: Math.random(), k: rnd(0.8, 1.25) })) };
			this.birdMat.uniforms.uGlow.value = +P.glow > 0.5 ? 0.6 : 0;
			this.birds.count = n;
		} else {
			const n = type === 'jelly' ? 9 : 22;
			const col = new THREE.Color(P.wisp || '#c8ff9a');
			const pts = glowPoints(n, (a, i) => { a[i * 4] = rnd(-1, 1); a[i * 4 + 1] = rnd(-0.3, 0.3); a[i * 4 + 2] = rnd(-1, 1); a[i * 4 + 3] = Math.random(); }, 0, col, true, type === 'jelly' ? 70 : 3, type === 'jelly' ? 220 : 60);
			this.scene.add(pts);
			this.fx = { pts, pos: c, name: type === 'jelly' ? 'Creature sospese tra le nubi' : 'Luci vaganti nel buio', v: new THREE.Vector3(Math.sin(heading), 0, Math.cos(heading)).multiplyScalar(type === 'jelly' ? 4 : 6) };
			// the lights float: keep their height (not on the ground)
			const y = c.y;
			this.fx.v.y = 0;
			this.fx.fixY = y;
		}
	}

	_stepFlock(dt, flight, origin) {
		const f = this.flock;
		f.c.addScaledVector(f.v, dt);
		// gentle turns
		const turn = Math.sin(this.t * 0.13) * 0.12 * dt;
		f.v.applyAxisAngle(this._v.set(0, 1, 0), turn);
		const hd = Math.atan2(f.v.x, f.v.z);
		for (let i = 0; i < f.n; i++) {
			const b = f.m[i];
			const wob = this._v.set(Math.sin(this.t * 0.7 + b.ph * 20) * 6, Math.sin(this.t * 0.9 + b.ph * 13) * 3, Math.cos(this.t * 0.6 + b.ph * 17) * 6);
			const p = f.c.clone().add(b.o).add(wob);
			this._q.setFromEuler(new THREE.Euler(0, hd, Math.sin(this.t + b.ph * 6) * 0.25));
			const s = f.big * b.k * 1.2;
			this._m.compose(new THREE.Vector3(p.x - origin.x, p.y, p.z - origin.y), this._q, new THREE.Vector3(s, s, s));
			this.birds.setMatrixAt(i, this._m);
		}
		this.birds.instanceMatrix.needsUpdate = true;
		const d = Math.hypot(f.c.x - flight.pos.x, f.c.z - flight.pos.z);
		const behind = this._v.set(f.c.x - flight.pos.x, 0, f.c.z - flight.pos.z).dot(flight.fwd) < 0;
		if (d > 7000 || (behind && d > 2500)) { this.flock = null; this.birds.count = 0; this.flockT = rnd(35, 75); }
		else if (d < 1800) this.label = 'Uno stormo in volo';
	}

	_spawnHerd(flight, H) {
		const ahead = flight.fwd.clone().setY(0).normalize();
		const side = new THREE.Vector3(-ahead.z, 0, ahead.x);
		for (let tries = 0; tries < 5; tries++) {
			const c = flight.pos.clone().addScaledVector(ahead, flight.speed * 8 + 700).addScaledVector(side, rnd(-250, 250));
			const h = H.h(c.x, c.z, 6);
			const hx = H.h(c.x + 20, c.z, 6), hz = H.h(c.x, c.z + 20, 6);
			if ((this.P.waterOn && h < this.wl + 3) || Math.hypot(hx - h, hz - h) > 9) continue;
			const n = Math.floor(rnd(12, 28));
			const a = rnd(0, Math.PI * 2);
			this.herd = { c, dir: a, n, m: Array.from({ length: n }, () => ({ o: new THREE.Vector2(rnd(-1, 1) * 35, rnd(-1, 1) * 35), k: rnd(0.85, 1.2), y: h, ph: Math.random() })) };
			this.herdMesh.count = n;
			return;
		}
		this.herdT = 15;
	}

	_stepHerd(dt, flight, origin, H) {
		const hd = this.herd;
		hd.dir += Math.sin(this.t * 0.05) * 0.05 * dt;
		const v = 1.2;
		hd.c.x += Math.sin(hd.dir) * v * dt;
		hd.c.z += Math.cos(hd.dir) * v * dt;
		const upd = (Math.floor(this.t * 20) % 3) === 0;
		for (let i = 0; i < hd.n; i++) {
			const b = hd.m[i];
			const x = hd.c.x + b.o.x, z = hd.c.z + b.o.y;
			if (upd || b.y === undefined) b.y = H.h(x, z, 6);
			this._q.setFromAxisAngle(this._v.set(0, 1, 0), hd.dir + Math.PI + Math.sin(this.t * 0.2 + b.ph * 9) * 0.3);
			this._m.compose(new THREE.Vector3(x - origin.x, b.y - 0.1, z - origin.y), this._q, new THREE.Vector3(b.k, b.k, b.k));
			this.herdMesh.setMatrixAt(i, this._m);
		}
		this.herdMesh.instanceMatrix.needsUpdate = true;
		const d = Math.hypot(hd.c.x - flight.pos.x, hd.c.z - flight.pos.z);
		const behind = this._v.set(hd.c.x - flight.pos.x, 0, hd.c.z - flight.pos.z).dot(flight.fwd) < 0;
		if (d > 7000 || (behind && d > 2000)) { this.herd = null; this.herdMesh.count = 0; this.herdT = rnd(45, 100); }
		else if (d < 1500) this.label = HERDS[this.P.id].name;
	}

	_spawnPoi(flight, H) {
		const P = this.P;
		const w0 = P.poiw;
		if (!w0 || !w0.length || +P.gas > 0.5) { this.poiT = 1e9; return; }
		const ahead = flight.fwd.clone().setY(0).normalize();
		const side = new THREE.Vector3(-ahead.z, 0, ahead.x);
		for (let tries = 0; tries < 4; tries++) {
			const D = flight.speed * 12 + 900;
			const c = flight.pos.clone().addScaledVector(ahead, D).addScaledVector(side, (Math.random() < 0.5 ? -1 : 1) * rnd(140, 280));
			const h = H.h(c.x, c.z);
			if (P.waterOn && h < this.wl + 2) continue;
			const ww = w0.filter((e) => !this.poiHist.includes(e[0]) && POI_NAMES[e[0]]);
			const list = ww.length ? ww : w0.filter((e) => POI_NAMES[e[0]]);
			if (!list.length) return;
			let r = Math.random() * list.reduce((a, e) => a + e[1], 0), j = 0;
			while (j < list.length - 1 && r >= list[j][1]) r -= list[j++][1];
			const t = list[j][0];
			let y = h;
			for (const [ox, oz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) y = Math.min(y, H.h(c.x + ox * 18, c.z + oz * 18));
			c.y = y - 0.5;
			const g = buildPoi(t, P);
			g.rotation.y = rnd(0, Math.PI * 2);
			const s = rnd(0.9, 1.4);
			g.scale.setScalar(s);
			this.scene.add(g);
			this.poi = { g, pos: c, name: pick(POI_NAMES[t]) };
			this.poiHist.push(t);
			if (this.poiHist.length > 2) this.poiHist.shift();
			return;
		}
		this.poiT = 20;
	}

	_spawnTraffic(flight) {
		const s = makeShip();
		s.traverse((o) => {
			o.layers.set(2);
			if (o.isMesh && o.material && o.material.color && !(s.userData.plumes || []).includes(o)) {
				o.material = o.material.clone();
				if (o.material.color.getHSL({}).s < 0.2 && o.material.color.getHSL({}).l > 0.35) o.material.color.setHSL(rnd(0, 1), 0.35, 0.45);
				o.castShadow = true;
			}
		});
		this.scene.add(s);
		const right = new THREE.Vector3(-flight.fwd.z, 0, flight.fwd.x).normalize();
		this.traffic = { s, off: new THREE.Vector3((Math.random() < 0.5 ? -1 : 1) * rnd(45, 90), rnd(-10, 25), rnd(-160, -60)), right, t: 0, dur: rnd(20, 35) };
	}

	_stepTraffic(dt, flight, origin, H) {
		const tr = this.traffic;
		tr.t += dt;
		// it comes from behind, flies alongside, then breaks away and climbs
		const k = ss(0, 6, tr.t), out = ss(tr.dur - 6, tr.dur, tr.t);
		const right = this._v.set(-flight.fwd.z, 0, flight.fwd.x).normalize();
		const off = tr.off.clone();
		off.z = THREE.MathUtils.lerp(-260, tr.off.z + 40, k) + out * 600;
		off.x *= 1 + out * 3;
		off.y += out * 220;
		const p = flight.pos.clone().addScaledVector(right, off.x).addScaledVector(flight.fwd, off.z);
		p.y = Math.max(p.y + off.y, H.ground(p.x, p.z) + 30);
		tr.s.position.set(p.x - origin.x, p.y, p.z - origin.y);
		tr.s.quaternion.copy(flight.quat).multiply(this._q.setFromEuler(new THREE.Euler(out * 0.3, 0, -out * 0.6 * Math.sign(off.x) + Math.sin(tr.t * 0.8) * 0.06)));
		for (const pl of tr.s.userData.plumes || []) pl.scale.set(1, 1, 0.5 + flight.speed / 400);
		if (tr.t > 4 && tr.t < tr.dur - 4) this.label = 'Un\'altra nave vola accanto a te';
		if (tr.t > tr.dur) { this.scene.remove(tr.s); this.traffic = null; this.trafficT = rnd(90, 180); }
	}
}
