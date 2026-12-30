// The ship: a small original fighter built from simple shapes (no outside model), with glowing
// engines. It points along -Z, wings along X.
import * as THREE from './three/three.module.js';

function wing(span, root, tip, sweep, thick) {
	// a flat wing from the side of the hull to its tip, as a thin extruded outline (span < 0 for
	// the left side: drawn mirrored, so its faces stay the right way out)
	const s = new THREE.Shape();
	s.moveTo(0, -root / 2);
	s.lineTo(span, -root / 2 + sweep);
	s.lineTo(span, -root / 2 + sweep + tip);
	s.lineTo(0, root / 2);
	s.closePath();
	const g = new THREE.ExtrudeGeometry(s, { depth: thick, bevelEnabled: true, bevelThickness: thick * 0.4, bevelSize: thick * 0.5, bevelSegments: 1 });
	g.rotateX(Math.PI / 2);
	g.translate(0, thick / 2, 0);
	return g;
}

// the exhaust jet: two nested cones (a thin hot core inside a wider glow), drawn added to the
// picture. Along the jet: white-blue at the nozzle, then a row of bright "shock diamonds"
// (more of them, longer, with more thrust), a flicker, and the colour cooling towards the tail.
const EXH_VERT = /* glsl */ `
attribute float core;
varying float vZ;
varying float vCore;
varying vec3 vN;
varying vec3 vV;
void main() {
	vZ = position.z / 6.0;
	vCore = core;
	vec4 mv = modelViewMatrix * vec4(position, 1.0);
	vN = normalize(normalMatrix * normal);
	vV = normalize(-mv.xyz);
	gl_Position = projectionMatrix * mv;
}`;
const EXH_FRAG = /* glsl */ `
precision highp float;
uniform float uThr;
uniform float uT;
uniform float uSeed;
varying float vZ;
varying float vCore;
varying vec3 vN;
varying vec3 vV;
float h1(float x) { return fract(sin(x * 91.7 + uSeed) * 43758.5); }
float n1(float x) { float i = floor(x), f = fract(x); return mix(h1(i), h1(i + 1.0), f * f * (3.0 - 2.0 * f)); }
void main() {
	float z = clamp(vZ, 0.0, 1.0);
	// thicker where the eye looks through more of the jet (its middle), soft at its edges
	float thick = pow(abs(dot(normalize(vN), normalize(vV))), vCore > 0.5 ? 1.2 : 2.2);
	float fl = 0.82 + 0.18 * n1(uT * 31.0) + 0.1 * n1(uT * 67.0 + z * 9.0);
	float len = 1.0 - smoothstep(0.15 + 0.75 * uThr, 1.0, z);
	// shock diamonds: bright knots along the core when the engine pushes hard
	float nd = 3.0 + 3.0 * uThr;
	float dia = pow(0.5 + 0.5 * cos(z * nd * 6.2832 - 1.0), 8.0) * smoothstep(0.35, 0.9, uThr) * (1.0 - smoothstep(0.1, 0.8, z));
	vec3 hot = vec3(0.85, 0.93, 1.0), mid = vec3(0.35, 0.6, 1.0), cool = vec3(0.55, 0.28, 0.9);
	vec3 c = mix(hot, mid, smoothstep(0.0, 0.35, z));
	c = mix(c, cool, smoothstep(0.45, 1.0, z) * 0.6);
	float a;
	if (vCore > 0.5) {
		a = thick * len * (5.0 + 10.0 * dia) * (1.0 - smoothstep(0.0, 0.55 + 0.35 * uThr, z));
		c = mix(c, vec3(1.0), 0.5 + 0.5 * dia);
	} else {
		a = thick * len * 1.6 * (0.6 + 0.4 * uThr) * (1.0 - z * 0.6);
	}
	a *= fl * (0.25 + 0.95 * uThr);
	gl_FragColor = vec4(c * a, a);
}`;
const exhaustMat = new THREE.ShaderMaterial({
	uniforms: { uThr: { value: 0.3 }, uT: { value: 0 }, uSeed: { value: Math.random() * 10 } },
	vertexShader: EXH_VERT, fragmentShader: EXH_FRAG,
	transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
});
export const EXHAUST = exhaustMat.uniforms;

function exhaustGeometry() {
	const parts = [[0.42, 0.06, 6.0, 0], [0.2, 0.01, 4.2, 1]];   // radius at the nozzle, at the tail, length, core
	const pos = [], nor = [], core = [], idx = [];
	for (const [r0, r1, len, k] of parts) {
		const seg = 20, rings = 12, base = pos.length / 3;
		for (let j = 0; j <= rings; j++) {
			const t = j / rings, z = t * len;
			// a jet widens a little first, then tapers
			const r = r0 + (r1 - r0) * Math.pow(t, 0.8) + 0.08 * Math.sin(t * Math.PI) * (k ? 0.3 : 1);
			for (let i = 0; i <= seg; i++) {
				const a = (i / seg) * Math.PI * 2;
				pos.push(Math.cos(a) * r, Math.sin(a) * r, z);
				nor.push(Math.cos(a), Math.sin(a), (r0 - r1) / len);
				core.push(k);
			}
		}
		for (let j = 0; j < rings; j++) for (let i = 0; i < seg; i++) {
			const a = base + j * (seg + 1) + i, b = a + seg + 1;
			idx.push(a, b, a + 1, a + 1, b, b + 1);
		}
	}
	const g = new THREE.BufferGeometry();
	g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
	g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
	g.setAttribute('core', new THREE.Float32BufferAttribute(core, 1));
	g.setIndex(idx);
	return g;
}

export function makeShip() {
	const ship = new THREE.Group();
	const hull = new THREE.MeshStandardMaterial({ color: 0xdfe5ee, metalness: 0.35, roughness: 0.38 });
	const dark = new THREE.MeshStandardMaterial({ color: 0x27303d, metalness: 0.5, roughness: 0.45 });
	const accent = new THREE.MeshStandardMaterial({ color: 0x2f6fe0, metalness: 0.3, roughness: 0.4 });
	const glass = new THREE.MeshStandardMaterial({ color: 0x2c5a86, metalness: 0.15, roughness: 0.06, envMapIntensity: 1.6 });
	const glow = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.55, 0.8, 1.6) });
	// hull: a lathe (round) profile, nose at -Z
	const prof = [];
	const L = 11;
	for (let i = 0; i <= 20; i++) {
		const t = i / 20;
		const r = Math.pow(Math.sin(Math.min(t * 1.35, 1) * Math.PI / 2), 0.7) * 0.95 * (1 - 0.25 * t);
		prof.push(new THREE.Vector2(Math.max(r, 0.02), t * L - L * 0.55));
	}
	const hg = new THREE.LatheGeometry(prof, 20);
	hg.rotateX(-Math.PI / 2);
	hg.scale(1, 0.72, 1);
	const h = new THREE.Mesh(hg, hull);
	ship.add(h);
	// canopy
	const cg = new THREE.SphereGeometry(0.55, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2);
	cg.scale(1, 0.75, 2.4);
	const can = new THREE.Mesh(cg, glass);
	can.position.set(0, 0.5, -2.6);
	ship.add(can);
	// wings, swept, with blue tips
	for (const sgn of [-1, 1]) {
		const wg = wing(sgn * 4.6, 4.2, 1.3, 3.0, 0.12);
		const w = new THREE.Mesh(wg, hull);
		w.position.set(sgn * 0.6, -0.15, 1.6);
		ship.add(w);
		const tip = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.18, 1.5), accent);
		tip.position.set(sgn * 5.2, -0.1, 1.6 + 3.0 - 2.1 + 0.6);
		ship.add(tip);
		// tail fins, leaning out
		const fg = wing(sgn * 1.9, 2.2, 0.8, 1.5, 0.1);
		const f = new THREE.Mesh(fg, hull);
		f.rotation.z = sgn * (Math.PI / 2 - 0.35);
		f.position.set(sgn * 0.45, 0.35, 3.6);
		ship.add(f);
		// engines
		const eg = new THREE.CylinderGeometry(0.42, 0.5, 2.6, 16);
		eg.rotateX(Math.PI / 2);
		const e = new THREE.Mesh(eg, dark);
		e.position.set(sgn * 1.05, -0.2, 4.0);
		ship.add(e);
		const ng = new THREE.CircleGeometry(0.36, 16);
		const n = new THREE.Mesh(ng, glow);
		n.position.set(sgn * 1.05, -0.2, 5.32);
		ship.add(n);
		// the exhaust: a hot core and a wider glow, with shock diamonds and flicker (exhaustMat)
		const x = new THREE.Mesh(exhaustGeometry(), exhaustMat);
		x.position.set(sgn * 1.05, -0.2, 5.35);
		ship.add(x);
		(ship.userData.plumes ||= []).push(x);
	}
	ship.userData.radius = 6;
	return ship;
}
