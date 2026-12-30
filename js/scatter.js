// Trees, bushes, cacti, rocks, ice spires, crystals and alien mushrooms on the ground around the
// camera. Each kind is one shape drawn many times (instancing), in two levels of detail; the
// places come from scatter-worker.js. They are lit like the ground (sun, real-time shadows,
// sky, haze) and cast their own shadows. Original shapes. Spacetrip · ideato da Mario Spiezio.
import * as THREE from './three/three.module.js';
import { ATMO_UNIFORMS, ATMO_GLSL } from './atmosphere.js';
import { SHADOW_UNIFORMS, SHADOW_GLSL } from './shadows.js';

const CHUNK = 240;
const RADIUS = 860;      // nothing beyond (it fades out before)
const NEAR = 300;        // detailed shape up to here, simple shape beyond

// ------------------------------------------------------------------ small noise for the shapes
function h3(x, y, z) {
	let h = Math.imul(Math.floor(x) | 0, 73856093) ^ Math.imul(Math.floor(y) | 0, 19349663) ^ Math.imul(Math.floor(z) | 0, 83492791);
	h = Math.imul(h ^ (h >>> 13), 1274126177);
	return ((h ^ (h >>> 16)) & 0xffff) / 65535;
}
function n3(x, y, z) {
	const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
	const fx = x - ix, fy = y - iy, fz = z - iz;
	const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy), w = fz * fz * (3 - 2 * fz);
	const l = (a, b, t) => a + (b - a) * t;
	return l(l(l(h3(ix, iy, iz), h3(ix + 1, iy, iz), u), l(h3(ix, iy + 1, iz), h3(ix + 1, iy + 1, iz), u), v),
		l(l(h3(ix, iy, iz + 1), h3(ix + 1, iy, iz + 1), u), l(h3(ix, iy + 1, iz + 1), h3(ix + 1, iy + 1, iz + 1), u), v), w) * 2 - 1;
}

// a shape made of parts: positions, normals, colour, open-sky light (ao) and how much it sways
class Shape {
	constructor() { this.p = []; this.n = []; this.c = []; this.ao = []; this.wv = []; this.i = []; }
	// geo: a three.js geometry; m: its placement; col: colour; o: { ao(p), wind, soft: centre for
	// rounded light (foliage), disp(p, n) → new position }
	add(geo, m, col, o = {}) {
		const g = geo.index ? geo : geo;
		const pos = g.attributes.position, nor = g.attributes.normal;
		const base = this.p.length / 3;
		const nm = new THREE.Matrix3().getNormalMatrix(m);
		const v = new THREE.Vector3(), nn = new THREE.Vector3();
		for (let k = 0; k < pos.count; k++) {
			v.fromBufferAttribute(pos, k).applyMatrix4(m);
			nn.fromBufferAttribute(nor, k).applyMatrix3(nm).normalize();
			if (o.disp) o.disp(v, nn);
			if (o.soft) {
				const r = v.clone().sub(o.soft).normalize();
				nn.lerp(r, 0.75).normalize();
			}
			this.p.push(v.x, v.y, v.z);
			this.n.push(nn.x, nn.y, nn.z);
			const t = 0.88 + 0.24 * (n3(v.x * 0.9, v.y * 0.9, v.z * 0.9) * 0.5 + 0.5);
			this.c.push(col.r * t, col.g * t, col.b * t);
			this.ao.push(o.ao ? o.ao(v) : 1);
			this.wv.push(o.wind || 0);
		}
		if (g.index) for (let k = 0; k < g.index.count; k++) this.i.push(base + g.index.getX(k));
		else for (let k = 0; k < pos.count; k++) this.i.push(base + k);
		return this;
	}
	geometry() {
		const g = new THREE.BufferGeometry();
		g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
		g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
		g.setAttribute('col', new THREE.Float32BufferAttribute(this.c, 3));
		g.setAttribute('ao', new THREE.Float32BufferAttribute(this.ao, 1));
		g.setAttribute('wv', new THREE.Float32BufferAttribute(this.wv, 1));
		g.setIndex(this.i);
		g.computeBoundingSphere();
		return g;
	}
}

const M = (x, y, z, sx = 1, sy = 1, sz = 1, rx = 0, ry = 0, rz = 0) =>
	new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(sx, sy, sz));
const C = (h) => new THREE.Color(h);

// a lumpy ball (crowns of trees, bushes, rocks)
function lumpy(detail, amt, freq, seed) {
	return (v, n) => {
		const d = n3(v.x * freq + seed, v.y * freq, v.z * freq - seed) * 0.65 + n3(v.x * freq * 2.3, v.y * freq * 2.3 + seed, v.z * freq * 2.3) * 0.35;
		v.addScaledVector(n, d * amt);
	};
}

// ------------------------------------------------------------------ the shapes
function makeShape(kind, pal, lod) {
	const s = new Shape();
	const leaf = pal.low.clone().multiplyScalar(0.62), leaf2 = pal.high.clone().lerp(leaf, 0.55);
	const bark = C('#4a3a2c'), rock = pal.rock.clone();
	const near = lod === 0;
	const flatAO = (y0, y1, lo = 0.55) => (v) => lo + (1 - lo) * Math.min(Math.max((v.y - y0) / (y1 - y0), 0), 1);
	switch (kind) {
		case 'pine': {
			s.add(new THREE.CylinderGeometry(0.22, 0.42, 7, near ? 6 : 4, 1), M(0, 3.5, 0), bark, { ao: flatAO(0, 7, 0.5) });
			const tiers = near ? 5 : 2;
			for (let k = 0; k < tiers; k++) {
				const f = k / Math.max(tiers - 1, 1);
				const r = (near ? 3.3 : 3.0) * (1 - f * 0.72), h = near ? 4.4 - f * 1.4 : 7.5;
				const y = near ? 3.2 + k * 2.6 : 3.4 + k * 5.0;
				const cg = new THREE.ConeGeometry(r, h, near ? 11 : 6, 1, false);
				// jagged hanging edge: every other vertex of the rim lower and further out
				const pos = cg.attributes.position;
				for (let q = 0; q < pos.count; q++) {
					if (pos.getY(q) < -h * 0.49) {
						const a = Math.atan2(pos.getZ(q), pos.getX(q));
						const j = (Math.round(a / (Math.PI * 2 / (near ? 11 : 6))) & 1) ? 1.18 : 0.86;
						pos.setXYZ(q, pos.getX(q) * j, pos.getY(q) - (j > 1 ? 0.5 : 0), pos.getZ(q) * j);
					}
				}
				cg.computeVertexNormals();
				s.add(cg, M(0, y + h * 0.5, 0, 1, 1, 1, 0, k * 0.7, 0), leaf.clone().multiplyScalar(0.92 - f * 0.05 + (k & 1) * 0.06),
					{ ao: (v) => 0.45 + 0.55 * Math.min(Math.max((v.y - 2) / 14, 0), 1) * (0.6 + 0.4 * Math.min(Math.hypot(v.x, v.z) / r, 1)), wind: 0.05, soft: new THREE.Vector3(0, y + h * 0.15, 0) });
			}
			break;
		}
		case 'broad': {
			s.add(new THREE.CylinderGeometry(0.3, 0.55, 6.5, near ? 7 : 4, 1), M(0, 3.25, 0), bark, { ao: flatAO(0, 6.5, 0.45) });
			if (near) {
				s.add(new THREE.CylinderGeometry(0.12, 0.25, 3.6, 5, 1), M(0.9, 6.4, 0, 1, 1, 1, 0, 0, -0.75), bark, { ao: () => 0.6 });
				s.add(new THREE.CylinderGeometry(0.12, 0.25, 3.2, 5, 1), M(-0.7, 6.6, 0.5, 1, 1, 1, 0.5, 0, 0.7), bark, { ao: () => 0.6 });
			}
			const blobs = near ? [[0, 9.2, 0, 3.4], [1.9, 8.1, 0.8, 2.6], [-1.8, 8.3, -0.6, 2.7], [0.3, 7.6, -2.0, 2.4], [-0.6, 10.6, 1.0, 2.2]] : [[0, 9.0, 0, 3.6], [1.6, 8.0, 0.5, 2.8], [-1.6, 8.2, -0.6, 2.8]];
			const ctr = new THREE.Vector3(0, 8.8, 0);
			blobs.forEach(([x, y, z, r], k) => {
				s.add(new THREE.IcosahedronGeometry(r, near ? 1 : 0), M(x, y, z, 1, 0.85, 1), (k & 1 ? leaf2 : leaf).clone(),
					{ disp: lumpy(1, r * 0.22, 0.9, k * 3.1), soft: ctr, wind: 0.04, ao: (v) => 0.42 + 0.58 * Math.min(Math.max((v.y - 6.5) / 5.5, 0), 1) * (0.55 + 0.45 * Math.min(v.distanceTo(ctr) / 4.2, 1)) });
			});
			break;
		}
		case 'palm': {
			// a curved trunk in four pieces, fronds hanging from the top
			let px = 0, py = 0;
			const segs = near ? 4 : 2;
			for (let k = 0; k < segs; k++) {
				const len = 11 / segs, tilt = 0.06 + k * 0.08;
				s.add(new THREE.CylinderGeometry(0.28 - k * 0.02, 0.36 - k * 0.02, len, near ? 7 : 4, 1), M(px + Math.sin(tilt) * len * 0.5, py + Math.cos(tilt) * len * 0.5, 0, 1, 1, 1, 0, 0, -tilt), bark.clone().multiplyScalar(1.25), { ao: () => 0.75 });
				px += Math.sin(tilt) * len;
				py += Math.cos(tilt) * len;
			}
			const top = new THREE.Vector3(px, py, 0);
			const fr = near ? 8 : 5;
			for (let k = 0; k < fr; k++) {
				const b = (k / fr) * Math.PI * 2;
				const g = new THREE.PlaneGeometry(1.3, 6.2, 1, near ? 6 : 2);
				const pos = g.attributes.position;
				for (let q = 0; q < pos.count; q++) {
					const t = (pos.getY(q) + 3.1) / 6.2;                 // 0 at the trunk, 1 at the tip
					pos.setXYZ(q, pos.getX(q) * (1 - t * 0.7) * (near && (q & 2) ? 1.25 : 1), t * 6.2, -t * t * 2.6);
				}
				g.computeVertexNormals();
				s.add(g, new THREE.Matrix4().makeRotationY(-b).premultiply(new THREE.Matrix4().makeTranslation(top.x, top.y - 0.2, top.z)).multiply(new THREE.Matrix4().makeRotationX(-1.1)), leaf.clone().multiplyScalar(1.1),
					{ soft: top, wind: 0.09, ao: () => 0.8 });
			}
			break;
		}
		case 'cactus': {
			const g = C('#4d6b3a');
			const ribbed = (r1, r2, h) => {
				const cg = new THREE.CylinderGeometry(r1, r2, h, near ? 12 : 6, 2);
				const pos = cg.attributes.position;
				for (let q = 0; q < pos.count; q++) {
					const a = Math.atan2(pos.getZ(q), pos.getX(q));
					const k = 1 + 0.08 * Math.cos(a * 6);
					pos.setX(q, pos.getX(q) * k);
					pos.setZ(q, pos.getZ(q) * k);
				}
				cg.computeVertexNormals();
				return cg;
			};
			s.add(ribbed(0.55, 0.65, 7), M(0, 3.5, 0), g, { ao: flatAO(0, 7, 0.6) });
			s.add(new THREE.SphereGeometry(0.55, near ? 10 : 5, 4, 0, Math.PI * 2, 0, Math.PI / 2), M(0, 7, 0), g, { ao: () => 1 });
			s.add(ribbed(0.36, 0.38, 2.6), M(1.15, 4.6, 0), g, { ao: () => 0.85 });
			s.add(ribbed(0.3, 0.3, 1.2), M(0.75, 3.4, 0, 1, 1, 1, 0, 0, 1.2), g, { ao: () => 0.8 });
			s.add(ribbed(0.34, 0.36, 2.0), M(-1.05, 4.0, 0.2), g, { ao: () => 0.85 });
			s.add(ribbed(0.3, 0.3, 1.0), M(-0.68, 3.0, 0.12, 1, 1, 1, 0, 0, -1.2), g, { ao: () => 0.8 });
			break;
		}
		case 'bush': {
			const c = pal.sand.clone().lerp(C('#5a5230'), 0.6).multiplyScalar(0.7);
			s.add(new THREE.IcosahedronGeometry(1.8, near ? 1 : 0), M(0, 0.8, 0, 1.2, 0.62, 1.2), c,
				{ disp: lumpy(1, 0.45, 1.6, 2.0), soft: new THREE.Vector3(0, 0.3, 0), wind: 0.05, ao: flatAO(-0.2, 1.8, 0.5) });
			break;
		}
		case 'dead': {
			const c = C('#2a2320');
			s.add(new THREE.CylinderGeometry(0.22, 0.45, 8, near ? 6 : 4, 1), M(0, 4, 0, 1, 1, 1, 0.05, 0, 0.04), c, { ao: flatAO(0, 8, 0.55) });
			const br = near ? 5 : 2;
			for (let k = 0; k < br; k++) {
				const b = k * 2.4;
				s.add(new THREE.CylinderGeometry(0.05, 0.14, 3.2, 4, 1), M(Math.cos(b) * 0.9, 5 + k * 0.6, Math.sin(b) * 0.9, 1, 1, 1, Math.sin(b) * 0.9, 0, -Math.cos(b) * 0.9), c, { ao: () => 0.7 });
			}
			break;
		}
		case 'boulder': case 'iceblock': case 'cobble': {
			const ice = kind === 'iceblock';
			const c = ice ? C('#cfc8bd').lerp(pal.high, 0.25) : kind === 'cobble' ? C('#d8b88a') : rock.clone().lerp(pal.low, 0.2);
			const r = kind === 'cobble' ? 0.7 : ice ? 4 : 3.2;
			const g = new THREE.IcosahedronGeometry(r, ice ? 1 : (near ? (kind === 'cobble' ? 1 : 2) : (kind === 'cobble' ? 0 : 1)));
			s.add(g, M(0, r * 0.35, 0, 1.25, ice ? 0.75 : 0.62, 1.05), c, {
				disp: ice ? lumpy(1, r * 0.18, 0.5, 4.0) : lumpy(1, r * 0.28, 0.55 / r * 3, 1.0),
				ao: (v) => 0.5 + 0.5 * Math.min(Math.max(v.y / (r * 0.9), 0), 1),
			});
			break;
		}
		case 'ice': {
			const c = C('#b6d8f2');
			const g = new THREE.ConeGeometry(2.2, 16, near ? 6 : 4, near ? 3 : 1);
			const pos = g.attributes.position;
			for (let q = 0; q < pos.count; q++) {
				const y = pos.getY(q), a = y * 0.08;
				const x = pos.getX(q), z = pos.getZ(q);
				pos.setXYZ(q, x * Math.cos(a) - z * Math.sin(a) + y * 0.04, y, x * Math.sin(a) + z * Math.cos(a));
			}
			g.computeVertexNormals();
			s.add(g, M(0, 7, 0), c, { ao: flatAO(-1, 14, 0.6) });
			if (near) s.add(new THREE.ConeGeometry(1.1, 8, 5, 1), M(1.8, 3.2, 0.6, 1, 1, 1, 0.2, 0, -0.25), c, { ao: flatAO(-1, 8, 0.6) });
			break;
		}
		case 'crystal': {
			const c = C('#8b55ff');
			s.add(new THREE.CylinderGeometry(1.0, 1.1, 8, 6, 1), M(0, 4, 0, 1, 1, 1, 0.1, 0, 0.12), c, { ao: flatAO(0, 8, 0.65) });
			s.add(new THREE.ConeGeometry(1.0, 3.2, 6, 1), M(0.48, 9.5, 0.4, 1, 1, 1, 0.1, 0, 0.12), c, { ao: () => 1 });
			if (near) {
				s.add(new THREE.CylinderGeometry(0.55, 0.6, 4.5, 6, 1), M(1.6, 2.0, 0.3, 1, 1, 1, 0.2, 0, -0.45), c, { ao: () => 0.8 });
				s.add(new THREE.ConeGeometry(0.55, 1.8, 6, 1), M(2.75, 4.1, 0.75, 1, 1, 1, 0.2, 0, -0.45), c, { ao: () => 1 });
			}
			break;
		}
		case 'mush': {
			s.add(new THREE.CylinderGeometry(0.45, 0.75, 8, near ? 8 : 5, 1), M(0, 4, 0), C('#c6bccc'), { ao: flatAO(0, 8, 0.5) });
			const cap = new THREE.SphereGeometry(4, near ? 14 : 7, near ? 5 : 3, 0, Math.PI * 2, 0, Math.PI / 2);
			s.add(cap, M(0, 7.6, 0, 1, 0.55, 1), C('#2fd6c8'), { ao: (v) => 0.6 + 0.4 * Math.min(Math.max((v.y - 7.6) / 2.2, 0), 1), soft: new THREE.Vector3(0, 6, 0) });
			// the underside, darker
			s.add(new THREE.CircleGeometry(4, near ? 14 : 7), M(0, 7.6, 0, 1, 1, 1, Math.PI / 2, 0, 0), C('#3a2f48'), { ao: () => 0.5 });
			break;
		}
	}
	return s.geometry();
}

// per world: [kind, density, steepest slope (normal.y), lowest over the water (m), highest (share of the relief)]
function plan(P) {
	const id = P.id;
	if (+P.gas > 0.5) return [];
	if (P.bare) {
		if (id === 'plutone') return [['iceblock', 0.22, 0.55, -1e9, 2]];
		if (id === 'titano') return [['cobble', 0.9, 0.82, 4, 2], ['boulder', 0.05, 0.6, 4, 2]];
		if (id === 'europa' || id === 'encelado') return [['ice', 0.08, 0.7, -1e9, 2]];
		return [['boulder', 0.16, 0.6, -1e9, 2]];
	}
	const T = {
		verde: [['broad', 0.55, 0.82, 4, 0.55], ['pine', 0.35, 0.78, 30, 0.8], ['boulder', 0.05, 0.5, 2, 2]],
		terra: [['broad', 0.6, 0.82, 4, 0.5], ['pine', 0.45, 0.76, 40, 0.85], ['palm', 0.12, 0.88, 1.5, 0.12], ['boulder', 0.05, 0.5, 2, 2]],
		monti: [['pine', 0.55, 0.75, 6, 0.62], ['boulder', 0.12, 0.45, 2, 2]],
		oceano: [['palm', 0.4, 0.85, 1.5, 0.25], ['broad', 0.35, 0.8, 15, 0.7]],
		deserto: [['cactus', 0.1, 0.85, -1e9, 0.5], ['bush', 0.16, 0.8, -1e9, 0.6], ['boulder', 0.1, 0.5, -1e9, 2]],
		vulcano: [['dead', 0.12, 0.8, 3, 0.6], ['boulder', 0.16, 0.45, -1e9, 2]],
		ghiaccio: [['ice', 0.12, 0.7, -1e9, 2], ['boulder', 0.05, 0.5, -1e9, 2]],
		alieno: [['mush', 0.4, 0.8, 3, 0.75], ['crystal', 0.14, 0.55, -1e9, 2]],
	};
	return T[id] || [['boulder', 0.08, 0.5, -1e9, 2]];
}

const VERT = /* glsl */ `
attribute vec3 col;
attribute float ao;
attribute float wv;
uniform vec3 uCam;
uniform float uInvR2;
uniform float uTime;
uniform vec2 uOrigin;
varying vec3 vRel;
varying vec3 vN;
varying vec3 vCol;
varying float vAo;
varying vec2 vPa;
varying float vH;
void main() {
	vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
	// the wind: the higher the part, the more it sways
	float ph = dot(instanceMatrix[3].xz + uOrigin, vec2(0.013, 0.017));
	float sw = sin(uTime * 1.3 + ph * 6.0 + position.y * 0.12) * 0.07 + sin(uTime * 2.7 + ph * 11.0) * 0.03;
	wp.xz += vec2(sw, sw * 0.6) * wv * position.y;
	vRel = wp.xyz - uCam;
	vN = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
	vCol = col;
#ifdef USE_INSTANCING_COLOR
	vCol *= instanceColor;
#endif
	vAo = ao;
	vPa = wp.xz + uOrigin;
	vH = wp.y;
	wp.y -= dot(vRel.xz, vRel.xz) * uInvR2;
	gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const FRAG = /* glsl */ `
precision highp float;
${ATMO_GLSL}
${SHADOW_GLSL}
uniform float uWl;
uniform vec4 uFade;      // fades in between x..y, out between z..w (m)
uniform vec3 uLook;      // foliage (light through), gloss, glow
varying vec3 vRel;
varying vec3 vN;
varying vec3 vCol;
varying float vAo;
varying vec2 vPa;
varying float vH;
float hh(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
void main() {
	float dist = length(vRel);
	// appear and disappear with the distance, a few pixels at a time (no pop)
	float th = hh(gl_FragCoord.xy);
	float vis = smoothstep(uFade.x, uFade.y, dist) * (1.0 - smoothstep(uFade.z, uFade.w, dist));
	if (vis < th) discard;
	vec3 n = normalize(vN);
	if (!gl_FrontFacing) n = -n;
	vec3 v = vRel / dist;
	float ndl = dot(n, uSun);
	float wRT;
	float rt = shadowRT(uCam + vRel - vec3(0.0, dot(vRel.xz, vRel.xz) * uInvR2, 0.0), max(ndl, 0.25), wRT);
	float sh = mix(1.0, rt, wRT) * (1.0 - cloudShadow(vPa, vH));
	float day = dayK();
	vec3 c = vCol;
	float up = smoothstep(-0.02, 0.06, uSun.y);
	// leaves let some light through and wrap it round; rock and bark do not
	float diff = uLook.x > 0.5 ? max(ndl * 0.65 + 0.35, 0.0) : max(ndl, 0.0);
	vec3 sunL = uSunCol * diff * sh * up * 2.4 * (1.0 - 0.75 * uSoft);
	if (uLook.x > 0.5) sunL += uSunCol * pow(max(dot(v, uSun), 0.0), 4.0) * 0.9 * sh * up * (1.0 - 0.75 * uSoft);
	sunL += uSun2Col * max(dot(n, uSun2), 0.0) * 2.2 * smoothstep(-0.02, 0.06, uSun2.y);
	vec3 skyL = mix(uSkyH * 0.55, uSkyZ * 0.9, n.y * 0.5 + 0.5) * (0.12 + 0.88 * day) * 0.75 * (1.0 + 1.3 * uSoft);
	skyL += uSunCol * 0.12 * day * (1.0 - min(length(uSkyH) * 3.0, 1.0));
	vec3 lit = c * (sunL * (0.55 + 0.45 * vAo) + skyL * vAo);
	if (uLook.y > 0.0) lit += uSunCol * pow(max(dot(reflect(v, n), uSun), 0.0), 60.0) * sh * up * uLook.y;
	if (uLook.z > 0.0) lit += c * uLook.z * (0.5 + 0.5 * vAo);
	lit = applyFog(lit, vRel, dist);
	gl_FragColor = vec4(lit, clamp(vH - uWl, 0.5, 9000.0));
}`;

export class Scatter {
	constructor(scene, P, seed, H) {
		this.P = P;
		this.H = H;
		this.kinds = [];
		this.chunks = new Map();     // key → { lists } or 'asked'
		this.dirty = false;
		this.lastBuild = 0;
		this.buildPos = new THREE.Vector3(1e9, 0, 0);
		const pl = plan(P);
		this.on = pl.length > 0;
		if (!this.on) return;
		const pal = { low: C(P.col.low), high: C(P.col.high), rock: C(P.col.rock), sand: C(P.col.sand) };
		const wl = P.waterOn ? H.waterLevel() : -1e6;
		for (const [kind, dens, ny, minh, maxf] of pl) {
			const k = { kind, meshes: [] };
			const foliage = ['pine', 'broad', 'palm', 'bush', 'mush'].includes(kind) ? 1 : 0;
			const gloss = kind === 'ice' ? 0.6 : kind === 'crystal' ? 0.8 : kind === 'iceblock' ? 0.15 : 0;
			const glow = kind === 'crystal' ? 0.55 : kind === 'mush' ? 0.35 : kind === 'iceblock' ? 0.12 : 0;
			for (let lod = 0; lod < 2; lod++) {
				const geo = makeShape(kind, pal, lod);
				const mat = new THREE.ShaderMaterial({
					uniforms: {
						...ATMO_UNIFORMS, ...SHADOW_UNIFORMS,
						uWl: { value: wl },
						uFade: { value: lod === 0 ? new THREE.Vector4(-2, -1, NEAR - 30, NEAR + 30) : new THREE.Vector4(NEAR - 30, NEAR + 30, RADIUS - 200, RADIUS - 20) },
						uLook: { value: new THREE.Vector3(foliage, gloss, glow) },
					},
					vertexShader: VERT,
					fragmentShader: FRAG,
					side: foliage ? THREE.DoubleSide : THREE.FrontSide,
				});
				const cap = lod === 0 ? 2500 : 7000;
				const mesh = new THREE.InstancedMesh(geo, mat, cap);
				mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
				mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3);
				mesh.count = 0;
				mesh.frustumCulled = false;
				mesh.layers.set(3);
				mesh.castShadow = false;
				mesh.userData.cap = cap;
				scene.add(mesh);
				k.meshes.push(mesh);
			}
			this.kinds.push(k);
		}
		this.worker = new Worker(new URL('./scatter-worker.js', import.meta.url), { type: 'module' });
		this.worker.postMessage({
			type: 'planet', planet: P, seed, hseed: Math.floor(Math.random() * 2 ** 30),
			// denser than the old app: real woods, not scattered groups
			plan: pl.map(([kind, dens, ny, minh, maxf]) => ({ kind, dens: Math.min(dens * (['broad', 'pine', 'palm', 'mush'].includes(kind) ? 1.1 : 0.6), 0.95), ny, minh, maxf })),
		});
		this.inFlight = 0;
		this.worker.onmessage = (e) => {
			this.inFlight--;
			const c = this.chunks.get(e.data.key);
			if (c) { c.lists = e.data.lists; this.dirty = true; }
		};
		this._m = new THREE.Matrix4();
		this._q = new THREE.Quaternion();
		this._v = new THREE.Vector3();
		this._s = new THREE.Vector3();
		this._c = new THREE.Color();
	}

	// keep the squares around the camera, ask for new ones, and from time to time put every thing
	// in its mesh (detailed near, simple far)
	update(cam, origin, now) {
		if (!this.on) return;
		const ax = cam.x + origin.x, az = cam.z + origin.y;
		const ccx = Math.floor(ax / CHUNK), ccz = Math.floor(az / CHUNK);
		const R = Math.ceil(RADIUS / CHUNK) + 1;
		const want = [];
		for (let j = -R; j <= R; j++) {
			for (let i = -R; i <= R; i++) {
				const cx = ccx + i, cz = ccz + j;
				const dx = (cx + 0.5) * CHUNK - ax, dz = (cz + 0.5) * CHUNK - az;
				const d = Math.hypot(dx, dz);
				if (d > RADIUS + CHUNK * 0.75) continue;
				const key = cx + ',' + cz;
				if (!this.chunks.has(key)) want.push([d, key, cx, cz]);
			}
		}
		want.sort((a, b) => a[0] - b[0]);
		for (const [, key, cx, cz] of want) {
			if (this.inFlight >= 3) break;
			this.chunks.set(key, { cx, cz, lists: null });
			this.worker.postMessage({ type: 'chunk', key, cx, cz });
			this.inFlight++;
		}
		for (const [key, c] of this.chunks) {
			const d = Math.hypot((c.cx + 0.5) * CHUNK - ax, (c.cz + 0.5) * CHUNK - az);
			if (d > RADIUS + CHUNK * 1.5) { this.chunks.delete(key); this.dirty = true; }
		}
		const moved = Math.hypot(cam.x - this.buildPos.x, cam.z - this.buildPos.z);
		if ((this.dirty && now - this.lastBuild > 250) || moved > 60) this._build(cam, origin, now);
	}

	// the floating origin moved: everything again in the new place
	shifted() { this.buildPos.set(1e9, 0, 0); }

	_build(cam, origin, now) {
		this.dirty = false;
		this.lastBuild = now;
		this.buildPos.copy(cam);
		const ax = cam.x + origin.x, az = cam.z + origin.y;
		const sink = { boulder: 0.6, iceblock: 0.8, cobble: 0.15, ice: 1.0, crystal: 0.8 };
		this.kinds.forEach((k, vi) => {
			const [mn, mf] = k.meshes;
			let nn = 0, nf = 0;
			const sk = sink[k.kind] ?? 0.4;
			for (const c of this.chunks.values()) {
				const L = c.lists && c.lists[vi];
				if (!L) continue;
				for (let q = 0; q < L.length; q += 6) {
					const x = L[q], h = L[q + 1], z = L[q + 2];
					const d = Math.hypot(x - ax, z - az);
					if (d > RADIUS) continue;
					this._q.setFromAxisAngle(this._v.set(0, 1, 0), L[q + 3]);
					this._s.setScalar(L[q + 4]);
					this._m.compose(this._v.set(x - origin.x, h - sk * L[q + 4], z - origin.y), this._q, this._s);
					const t = 0.82 + 0.36 * L[q + 5];
					this._c.setRGB(t, t * (0.95 + 0.1 * L[q + 5]), t);
					if (d < NEAR + 40 && nn < mn.userData.cap) { mn.setMatrixAt(nn, this._m); mn.setColorAt(nn, this._c); nn++; }
					if (d > NEAR - 40 && nf < mf.userData.cap) { mf.setMatrixAt(nf, this._m); mf.setColorAt(nf, this._c); nf++; }
				}
			}
			mn.count = nn; mf.count = nf;
			mn.instanceMatrix.needsUpdate = true; mf.instanceMatrix.needsUpdate = true;
			mn.instanceColor.needsUpdate = true; mf.instanceColor.needsUpdate = true;
		});
	}
}
