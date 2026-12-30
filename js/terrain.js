// The ground: a quadtree of squares around the camera, each built by a worker
// (terrain-worker.js). Near squares are 64 m wide with a vertex every metre, far ones up to
// 16 km; a square splits only when its four children are ready, and each vertex slides
// smoothly between its own height and its parent's, so detail never pops.
import * as THREE from './three/three.module.js';
import { ATMO_UNIFORMS, ATMO_GLSL } from './atmosphere.js';
import { SHADOW_UNIFORMS, SHADOW_GLSL } from './shadows.js';

const N = 64;
const LEAF = 64;
const LEVELS = 10;           // 64 m .. 32 km
const ROOT = LEAF * 2 ** (LEVELS - 1);
const K = 2.6;               // a square splits when the camera is closer than K times its size
const VIEW = 22000;          // nothing beyond this distance (more when flying high)
const MAX_TILES = 900;

function makeIndex() {
	const V = N + 1;
	const idx = [];
	for (let j = 0; j < N; j++) {
		for (let i = 0; i < N; i++) {
			const a = j * V + i, b = a + 1, c = a + V, d = c + 1;
			idx.push(a, c, b, b, c, d);
		}
	}
	const E = 4 * N;
	const edge = [];
	for (let i = 0; i < N; i++) edge.push(i);
	for (let j = 0; j < N; j++) edge.push(j * V + N);
	for (let i = N; i > 0; i--) edge.push(N * V + i);
	for (let j = N; j > 0; j--) edge.push(j * V);
	for (let k = 0; k < E; k++) {
		const e0 = edge[k], e1 = edge[(k + 1) % E];
		const s0 = V * V + k, s1 = V * V + (k + 1) % E;
		idx.push(e0, e1, s0, e1, s1, s0);
	}
	return new THREE.Uint16BufferAttribute(idx, 1);
}

const VERT = /* glsl */ `
attribute float hm;
attribute vec4 spl;
attribute vec2 lit;
uniform vec2 uMorph;     // distances where this square starts and ends turning into its parent
uniform vec3 uTileO;     // the square's corner, relative to the floating origin
uniform vec2 uOrigin;
uniform float uInvR2;
uniform vec3 uCam;       // the eye (also when the shadows are drawn from the sun)
varying vec3 vRel;       // position relative to the camera
varying vec3 vN;
varying vec4 vSpl;
varying vec2 vLit;
varying vec2 vPa;        // absolute x, z
varying float vH;
void main() {
	vec3 p = position;
	vec3 wp = uTileO + p;
	float d = distance(wp, uCam);
	float m = clamp((d - uMorph.x) / max(uMorph.y - uMorph.x, 1.0), 0.0, 1.0);
	p.y = mix(p.y, hm, m);
	wp.y = p.y;
	vRel = wp - uCam;
	vN = normal;
	vSpl = spl;
	vLit = lit;
	vPa = wp.xz + uOrigin;
	vH = p.y;
	// the round planet: far away the ground sinks below the horizon
	wp.y -= dot(vRel.xz, vRel.xz) * uInvR2;
	gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}`;

const FRAG = /* glsl */ `
precision highp float;
precision highp sampler2DArray;
${ATMO_GLSL}
${SHADOW_GLSL}
uniform sampler2DArray uCol;   // photographs: 0 grass, 1 rock, 2 sand, 3 snow, 4 dry earth
uniform sampler2DArray uNor;
uniform vec3 uTone[5];         // multiplies each photograph towards the planet's palette
uniform vec3 uMean[5];         // the toned photograph's average colour (far away)
uniform float uWl;
uniform vec4 uKind;            // gas giant, lava, glowing moss, cracks (lineae)
uniform vec3 uPal[4];          // gas bands / cracks: low, rock, high, sand (linear)
uniform float uAmp;            // relief of the planet (m)
uniform float uFarm;           // farmland on this world (0 none)

// the same value noise as noise.js (vn), so the fields drawn here and the trees placed by the
// worker agree on where the fields are
float hshG(vec2 p) {
	uint qx = uint(int(floor(p.x))), qy = uint(int(floor(p.y)));
	uint h = (qx * 1597334677u) ^ (qy * 3812015801u);
	h = (h ^ (h >> 16u)) * 2146121005u;
	h = (h ^ (h >> 15u)) * 2221713035u;
	h = h ^ (h >> 16u);
	return float(h >> 8u) / 16777216.0;
}
float vnG(vec2 p) {
	vec2 i = floor(p), f = fract(p);
	vec2 u = f * f * (3.0 - 2.0 * f);
	float a = hshG(i), b = hshG(i + vec2(1, 0)), c = hshG(i + vec2(0, 1)), d = hshG(i + vec2(1, 1));
	return mix(mix(a, b, u.x), mix(c, d, u.x), u.y) * 2.0 - 1.0;
}
varying vec3 vRel;
varying vec3 vN;
varying vec4 vSpl;
varying vec2 vLit;
varying vec2 vPa;
varying float vH;

float h12(vec2 p) {
	vec3 q = fract(vec3(p.xyx) * 0.1031);
	q += dot(q, q.yzx + 33.33);
	return fract((q.x + q.y) * q.z);
}
float vnoise(vec2 p) {
	vec2 i = floor(p), f = fract(p);
	vec2 u = f * f * (3.0 - 2.0 * f);
	return mix(mix(h12(i), h12(i + vec2(1, 0)), u.x), mix(h12(i + vec2(0, 1)), h12(i + vec2(1, 1)), u.x), u.y);
}

float gMix;   // where the second, turned copy of the photographs shows (anti-repetition)

// one photograph, colour and bump; two copies (one turned and shifted) mixed by a broad noise,
// so the repeats never line up into a grid
void layerTop(float L, vec2 uv, inout vec3 col, inout vec2 bump, float w) {
	vec2 uvb = mat2(0.6, -0.8, 0.8, 0.6) * uv + vec2(0.43, 0.19);
	vec3 ca = texture(uCol, vec3(uv, L)).rgb, cb = texture(uCol, vec3(uvb, L)).rgb;
	vec2 na = texture(uNor, vec3(uv, L)).rg * 2.0 - 1.0, nb = texture(uNor, vec3(uvb, L)).rg * 2.0 - 1.0;
	nb = mat2(0.6, 0.8, -0.8, 0.6) * nb;
	col += mix(ca, cb, gMix) * uTone[int(L)] * w;
	bump += mix(na, nb, gMix) * w;
}

void main() {
	float dist = length(vRel);
	vec3 n = normalize(vN);
	vec4 s = vSpl;
	vec2 pa = vPa;
	// photographs fade into their own average colour far away (nothing would be left but shimmer)
	float near = 1.0 - smoothstep(900.0, 3500.0, dist);
	// big patches: some grass is dry earth, the tones vary a little
	float mac = vnoise(pa * 0.0021) * 0.65 + vnoise(pa * 0.011) * 0.35;
	float dirt = smoothstep(0.55, 0.8, mac) * 0.75;
	gMix = smoothstep(0.35, 0.65, vnoise(pa * 0.013 + 5.0));
	vec3 col = vec3(0.0);
	vec2 bump = vec2(0.0);
	// the photographs at two fixed sizes, the larger one taking over with the distance
	// (no fine grid of repeats far away)
	float kf = smoothstep(120.0, 700.0, dist);
	if (near > 0.0) {
		vec3 an = abs(n);
		float side = smoothstep(0.55, 0.8, 1.0 - an.y);
		for (int lv = 0; lv < 2; lv++) {
			float wl = lv == 0 ? 1.0 - kf : kf;
			if (wl < 0.01) continue;
			float sc = lv == 0 ? 7.0 : 41.0;
			vec2 uv = pa / sc + (lv == 0 ? vec2(0.0) : vec2(0.37, 0.71));
			vec3 c1 = vec3(0.0);
			vec2 b1 = vec2(0.0);
			if (s.x > 0.01) {
				layerTop(0.0, uv, c1, b1, s.x * (1.0 - dirt));
				layerTop(4.0, uv, c1, b1, s.x * dirt);
			}
			if (s.y > 0.01) {
				// rock on steep faces: projected from above and from the sides it faces, the three
				// pictures mixed (never stretched)
				float wTop = 1.0 - side;
				float wx = smoothstep(0.35, 0.65, an.x / max(an.x + an.z, 1e-3));
				if (wTop > 0.01) layerTop(1.0, uv * 0.77, c1, b1, s.y * wTop);
				if (side > 0.01 && wx > 0.01) layerTop(1.0, vec2(pa.y, vH) / (sc * 1.3), c1, b1, s.y * side * wx);
				if (side > 0.01 && wx < 0.99) layerTop(1.0, vec2(pa.x, vH) / (sc * 1.3), c1, b1, s.y * side * (1.0 - wx));
			}
			if (s.z > 0.01) layerTop(2.0, uv, c1, b1, s.z);
			if (s.w > 0.01) layerTop(3.0, uv, c1, b1, s.w);
			col += c1 * wl;
			bump += b1 * wl;
		}
	}
	vec3 avg = uMean[0] * (1.0 - dirt) * s.x + uMean[4] * dirt * s.x + uMean[1] * s.y + uMean[2] * s.z + uMean[3] * s.w;
	col = mix(avg, col, near);
	col *= 0.78 + 0.44 * mac;
	vec2 pu = pa / 40.0;   // design units of the old app
	if (uFarm > 0.0) {
		// farmland: in the low, gentle land, patches of fields in rows, with hedges between them
		// (and woods among them, where the worker puts many trees)
		float hn = vH / max(uAmp, 1.0);
		float ny = normalize(vN).y;
		float zone = uFarm * smoothstep(0.78, 0.88, ny) * (1.0 - smoothstep(0.36, 0.5, hn)) * smoothstep(3.0, 12.0, vH - uWl);
		zone = min(zone * 1.6, 1.0) * smoothstep(-0.38, -0.12, vnG(pa * 0.00016 + 17.0) + 0.25 * (uFarm - 0.7));
		float wn = vnG(pa * 0.0009 + 31.0) * 0.62 + vnG(pa * 0.0035 + 7.0) * 0.28 + vnG(pa * 0.012 + 2.0) * 0.1;
		float fields = smoothstep(0.45, 0.55, zone) * (1.0 - smoothstep(0.3, 0.36, wn));
		if (fields > 0.0) {
			vec2 big = floor(pa / 1400.0);
			float ang = hshG(big + 7.0) * 3.1416;
			vec2 lp = mat2(cos(ang), -sin(ang), sin(ang), cos(ang)) * pa;
			vec2 sz = vec2(70.0 + 70.0 * hshG(big + 3.0), 45.0 + 50.0 * hshG(big + 5.0));
			vec2 cell = floor(lp / sz), f = fract(lp / sz);
			float k = hshG(cell + 11.0);
			vec3 crop = k < 0.25 ? vec3(0.55, 0.47, 0.17) : k < 0.5 ? vec3(0.22, 0.33, 0.09) : k < 0.68 ? vec3(0.14, 0.24, 0.07) : k < 0.84 ? vec3(0.3, 0.2, 0.11) : vec3(0.42, 0.37, 0.2);
			float px = max(dist * 0.0015, 0.3);
			float rows = 0.94 + 0.06 * sin(lp.x / 2.6 * 6.2832) * (1.0 - smoothstep(150.0, 600.0, dist));
			vec2 e = min(f, 1.0 - f) * sz;
			float hedge = 1.0 - smoothstep(1.2, 1.2 + px * 2.0, min(e.x, e.y));
			vec3 fc = mix(crop * rows * (0.9 + 0.2 * vnoise(pa * 0.05)), vec3(0.08, 0.15, 0.05), hedge * (1.0 - smoothstep(1500.0, 5000.0, dist)));
			col = mix(col, fc, fields);
		}
	}
	if (uKind.x > 0.5) {
		// gas giant: no ground, the tops of the clouds in bands
		float b = pu.y * 0.09 + (vnoise(pu * 0.06 + 3.0) * 2.0 - 1.0) * 2.5 + vH / 40.0 * 0.6;
		float s1 = 0.5 + 0.5 * sin(b * 3.0);
		float s2 = 0.5 + 0.5 * sin(b * 7.3 + 1.7);
		vec3 g = mix(uPal[0], uPal[1], s1);
		g = mix(g, uPal[2], s2 * s2 * 0.6);
		g = mix(g, uPal[3], smoothstep(0.6, 1.0, vnoise(pu * 0.35)) * 0.5);
		col = g * (0.9 + 0.2 * vnoise(pu * 2.7));
	}
	if (uKind.w > 0.0) {
		// reddish cracks across the ice (Europa, Enceladus, Pluto)
		float l1 = 1.0 - smoothstep(0.0, 0.05, abs(vnoise(pu * 0.06 + 5.0) * 2.0 - 1.0));
		float l2 = 1.0 - smoothstep(0.0, 0.035, abs(vnoise(pu * 0.13 + vec2(4.0, 1.0)) * 2.0 - 1.0));
		col = mix(col, uPal[1], clamp(l1 + l2 * 0.8, 0.0, 1.0) * uKind.w * (1.0 - smoothstep(4000.0, 15000.0, dist) * 0.5));
	}
	// the bumps of the photographs on the shape of the ground
	float bk = (1.0 - smoothstep(60.0, 900.0, dist)) * 0.55;
	n = normalize(n + vec3(bump.x, 0.0, bump.y) * bk);
	// wet sand by the water
	if (uWl > -1e4) {
		float wet = 1.0 - smoothstep(uWl, uWl + 2.5, vH);
		col *= 1.0 - 0.38 * wet;
	}
	// light: the sun (unless a mountain or a cloud is in the way), the sky, light off the ground
	float day = dayK();
	float ndl = max(dot(n, uSun), 0.0);
	// the shadows: in real time near the camera, worked out in advance further away
	float wRT;
	vec3 wq = uCam + vRel - vec3(0.0, dot(vRel.xz, vRel.xz) * uInvR2, 0.0);
	float rt = shadowRT(wq, max(dot(normalize(vN), uSun), 0.0), wRT);
	float sh = mix(vLit.x, rt, wRT) * (1.0 - cloudShadow(pa, vH));
	vec3 sunL = uSunCol * ndl * sh * smoothstep(-0.02, 0.06, uSun.y) * 2.6 * (1.0 - 0.75 * uSoft);
	// the light of the sky; without air the sky gives none (only a little from the ground around)
	vec3 skyL = mix(uSkyH * 0.55, uSkyZ * 0.9, n.y * 0.5 + 0.5) * (0.12 + 0.88 * day) * vLit.y * 0.75 * (1.0 + 1.3 * uSoft);
	skyL += col * uSunCol * 0.18 * day * vLit.y * (1.0 - min(length(uSkyH) * 3.0, 1.0));
	// a second sun: no shadows of its own, the mountains' shadow only roughly
	sunL += uSun2Col * max(dot(n, uSun2), 0.0) * (0.45 + 0.55 * vLit.x) * smoothstep(-0.02, 0.06, uSun2.y) * 2.6;
	vec3 bounce = col * uSunCol * max(-n.y * 0.5 + 0.2, 0.0) * 0.25 * day;
	vec3 lit = col * (sunL + skyL) + bounce;
	if (uKind.y > 0.5) {
		// lava glows in the cracks on the slopes
		// (in the cracks of the low ground and of the gullies, where a broad noise allows it)
		float cr = smoothstep(0.9, 0.99, 1.0 - abs(vnoise(pu * 1.3 + 2.0) * 2.0 - 1.0));
		cr *= smoothstep(0.45, 0.75, vnoise(pu * 0.09 + 11.0));
		cr *= 1.0 - smoothstep(-0.1, 0.35, vH / max(uAmp, 1.0));
		lit += vec3(1.0, 0.22, 0.03) * cr * 1.3 * (1.0 - smoothstep(2000.0, 9000.0, dist) * 0.6);
	}
	if (uKind.z > 0.5) {
		// glowing moss in the low ground (seen at night)
		float bl = smoothstep(0.62, 0.92, vnoise(pu * 1.2 + 7.0));
		float spots = smoothstep(0.7, 0.95, vnoise(pu * 9.0 + 2.3));
		float low = 1.0 - smoothstep(0.1, 0.45, vH / max(uAmp, 1.0));
		lit += vec3(0.08, 0.7, 0.55) * (bl * low * 0.12 + spots * bl * 0.16);
	}
	lit = applyFog(lit, vRel, dist);
	// alpha: the ground's height above the sea, exact, so the sea knows where it is in front of the
	// ground without relying on the depth buffer (which is too coarse at the shore far away)
	gl_FragColor = vec4(lit, clamp(vH - uWl, -9000.0, 9000.0));
}`;

export class Terrain {
	constructor(scene, planet, seed, textures) {
		this.scene = scene;
		this.P = planet;
		this.seed = seed;
		this.index = makeIndex();
		this.tiles = new Map();     // key -> tile
		this.pending = new Map();   // id -> key
		this.queue = [];            // keys waiting for a worker
		this.nextId = 1;
		this.frame = 0;
		this.group = new THREE.Group();
		scene.add(this.group);
		this.origin = new THREE.Vector2();
		this.wl = +planet.water * +planet.amp * 40;
		this.hasWater = planet.waterOn;
		this.material = new THREE.ShaderMaterial({
			uniforms: {
				...ATMO_UNIFORMS,
				...SHADOW_UNIFORMS,
				uCol: { value: textures.col },
				uNor: { value: textures.nor },
				uTone: { value: textures.tone },
				uMean: { value: textures.mean },
				uWl: { value: this.hasWater ? this.wl : -1e6 },
				uKind: { value: new THREE.Vector4(+planet.gas > 0.5 ? 1 : 0, +planet.lava > 0.5 ? 1 : 0, +planet.biolum > 0.5 ? 1 : 0, +(planet.lineae || 0)) },
				uPal: { value: ['low', 'rock', 'high', 'sand'].map((k) => new THREE.Color(planet.col[k])) },
				uAmp: { value: +planet.amp * 40 },
				uFarm: { value: +(planet.farm || 0) },
				uMorph: { value: new THREE.Vector2() },
				uTileO: { value: new THREE.Vector3() },
			},
			vertexShader: VERT,
			fragmentShader: FRAG,
		});
		// for the shadows: the same shape of the ground, depth only
		this.depthMat = new THREE.ShaderMaterial({
			uniforms: {
				uCam: ATMO_UNIFORMS.uCam, uOrigin: ATMO_UNIFORMS.uOrigin, uInvR2: ATMO_UNIFORMS.uInvR2,
				uMorph: { value: new THREE.Vector2() }, uTileO: { value: new THREE.Vector3() },
			},
			vertexShader: VERT,
			fragmentShader: 'void main() { gl_FragColor = vec4(1.0); }',
			colorWrite: false,
		});
		this.sel = [];
		// workers: as many as the phone has cores to spare
		const nw = Math.max(2, Math.min(6, (navigator.hardwareConcurrency || 4) - 2));
		this.workers = [];
		this.busy = [];
		for (let i = 0; i < nw; i++) {
			const w = new Worker(new URL('./terrain-worker.js', import.meta.url), { type: 'module' });
			w.onmessage = (e) => this._done(i, e.data);
			w.postMessage({ type: 'planet', planet: planet, seed: seed, sun: ATMO_UNIFORMS.uSun.value.toArray() });
			this.workers.push(w);
			this.busy.push(0);
		}
		this.ready = false;
	}

	// a new floating origin: every square moves by the same amount
	setOrigin(o) {
		this.origin.copy(o);
		for (const t of this.tiles.values()) {
			if (t.mesh) t.mesh.userData.uTileO.value.set(t.x0 - o.x, 0, t.z0 - o.y);
		}
	}

	_key(level, ix, iz) {
		return level * 1e12 + (ix + 5e5) * 1e6 + (iz + 5e5);
	}

	_request(level, ix, iz) {
		const key = this._key(level, ix, iz);
		let t = this.tiles.get(key);
		if (t) {
			t.used = this.frame;
			return t;
		}
		const size = LEAF * 2 ** level;
		t = { key, level, ix, iz, size, x0: ix * size, z0: iz * size, mesh: null, used: this.frame, state: 'queued', hmin: -500, hmax: 3000 };
		this.tiles.set(key, t);
		this.queue.push(t);
		return t;
	}

	_done(wi, m) {
		this.busy[wi]--;
		if (m.type !== 'tile') return;
		(this.arrived ||= []).push(m);
	}

	// squares back from the workers become meshes, a few a frame
	_upload(budget) {
		const list = this.arrived || [];
		while (list.length && budget-- > 0) this._make(list.shift());
	}

	_make(m) {
		const key = this.pending.get(m.id);
		this.pending.delete(m.id);
		const t = this.tiles.get(key);
		if (!t) return;
		const g = new THREE.BufferGeometry();
		g.setIndex(this.index);
		g.setAttribute('position', new THREE.BufferAttribute(m.pos, 3));
		g.setAttribute('hm', new THREE.BufferAttribute(m.hm, 1));
		g.setAttribute('normal', new THREE.BufferAttribute(m.nor, 3));
		g.setAttribute('spl', new THREE.BufferAttribute(m.spl, 4, true));
		g.setAttribute('lit', new THREE.BufferAttribute(m.lit, 2, true));
		g.boundingBox = new THREE.Box3(new THREE.Vector3(0, m.hmin, 0), new THREE.Vector3(t.size, m.hmax, t.size));
		g.boundingSphere = new THREE.Sphere();
		g.boundingBox.getBoundingSphere(g.boundingSphere);
		const mesh = new THREE.Mesh(g, this.material);
		// each square has its own corner and morph distances
		const uTileO = { value: new THREE.Vector3(t.x0 - this.origin.x, 0, t.z0 - this.origin.y) };
		const uMorph = { value: new THREE.Vector2(t.size * K * 0.55, t.size * K * 0.95) };
		mesh.userData.uTileO = uTileO;
		mesh.onBeforeRender = (r, s, c, geo, mat) => {
			mat.uniforms.uTileO.value.copy(uTileO.value);
			mat.uniforms.uMorph.value.copy(uMorph.value);
			mat.uniformsNeedUpdate = true;
		};
		mesh.position.set(0, 0, 0);
		mesh.matrixAutoUpdate = false;
		mesh.frustumCulled = false;
		mesh.visible = false;
		t.mesh = mesh;
		t.hmin = m.hmin;
		t.hmax = m.hmax;
		t.state = 'ready';
		this.group.add(mesh);
	}

	// distance from the camera to a square (its box)
	_dist(t, cam) {
		const ax = this.origin.x + cam.x, az = this.origin.y + cam.z;
		const dx = Math.max(t.x0 - ax, 0, ax - (t.x0 + t.size));
		const dz = Math.max(t.z0 - az, 0, az - (t.z0 + t.size));
		const dy = Math.max(t.hmin - cam.y, 0, cam.y - t.hmax);
		return Math.sqrt(dx * dx + dy * dy + dz * dz);
	}

	// which squares to draw this frame; ask the workers for the missing ones
	update(cam, frustum) {
		this.frame++;
		this._upload(this.ready ? 6 : 40);
		// seen from high up, the ground goes much further
		const alt = Math.max(cam.y - (this.wl || 0), 0);
		// up to the horizon of the round planet (radius 800 km)
		const hz = Math.sqrt(2 * 800000 * alt + alt * alt);
		this.view = Math.min(Math.max(VIEW + alt * 4.5, hz * 1.05, VIEW), 230000);
		ATMO_UNIFORMS.uView.value = this.view;
		for (const t of this.tiles.values()) if (t.mesh) t.mesh.visible = false;
		const ax = this.origin.x + cam.x, az = this.origin.y + cam.z;
		const rx = Math.floor(ax / ROOT), rz = Math.floor(az / ROOT);
		let drawn = 0;
		let missing = 0;
		const box = new THREE.Box3();
		this.sel.length = 0;
		const visit = (t) => {
			const d = this._dist(t, cam);
			if (d > this.view) return;
			if (t.level > 0 && d < t.size * K) {
				let ok = true;
				const kids = [];
				for (let q = 0; q < 4; q++) {
					const k = this._request(t.level - 1, t.ix * 2 + (q & 1), t.iz * 2 + (q >> 1));
					kids.push(k);
					if (k.state !== 'ready') ok = false;
				}
				if (ok) {
					for (const k of kids) visit(k);
					return;
				}
				missing++;
			}
			if (t.state !== 'ready') {
				missing++;
				return;
			}
			this.sel.push(t);
			box.min.set(t.x0 - this.origin.x, t.hmin, t.z0 - this.origin.y);
			box.max.set(t.x0 - this.origin.x + t.size, t.hmax, t.z0 - this.origin.y + t.size);
			if (frustum.intersectsBox(box)) {
				t.mesh.visible = true;
				drawn++;
			}
		};
		const nr = Math.ceil(this.view / ROOT);
		for (let i = -nr; i <= nr; i++) {
			for (let j = -nr; j <= nr; j++) {
				visit(this._request(LEVELS - 1, rx + i, rz + j));
			}
		}
		const all = missing === 0;
		this.ready = all;
		this.drawn = drawn;
		this._pump(cam);
		this._evict();
	}

	// for the shadow picture: the squares the sun sees, drawn with the depth material (on), then
	// back as they were (off)
	forShadow(frustum, on) {
		const box = this._sbox || (this._sbox = new THREE.Box3());
		if (on) {
			this._vis = this.sel.map((t) => t.mesh.visible);
			for (const t of this.sel) {
				box.min.set(t.x0 - this.origin.x, t.hmin, t.z0 - this.origin.y);
				box.max.set(t.x0 - this.origin.x + t.size, t.hmax, t.z0 - this.origin.y + t.size);
				t.mesh.visible = frustum.intersectsBox(box);
				t.mesh.material = this.depthMat;
			}
		} else {
			this.sel.forEach((t, i) => { t.mesh.visible = this._vis[i]; t.mesh.material = this.material; });
		}
	}

	// hand the waiting squares to free workers, nearest first
	_pump(cam) {
		if (!this.queue.length) return;
		this.queue = this.queue.filter((t) => this.tiles.get(t.key) === t && t.state === 'queued');
		this.queue.sort((a, b) => (this._dist(a, cam) / a.size) - (this._dist(b, cam) / b.size));
		for (let w = 0; w < this.workers.length; w++) {
			while (this.busy[w] < 2 && this.queue.length) {
				const t = this.queue.shift();
				const id = this.nextId++;
				this.pending.set(id, t.key);
				t.state = 'building';
				this.busy[w]++;
				this.workers[w].postMessage({ type: 'tile', id, x0: t.x0, z0: t.z0, size: t.size });
			}
		}
	}

	// forget the squares not used for a while
	_evict() {
		if (this.tiles.size < MAX_TILES) return;
		const old = [...this.tiles.values()].filter((t) => t.state === 'ready' && this.frame - t.used > 120).sort((a, b) => a.used - b.used);
		for (let i = 0; i < old.length && this.tiles.size > MAX_TILES * 0.8; i++) {
			const t = old[i];
			this.group.remove(t.mesh);
			t.mesh.geometry.dispose();
			this.tiles.delete(t.key);
		}
	}

	// the sun has moved a lot: shadows are worked out again
	resetLight() {
		for (const w of this.workers) w.postMessage({ type: 'sun', sun: ATMO_UNIFORMS.uSun.value.toArray() });
		for (const t of this.tiles.values()) {
			if (t.mesh) {
				this.group.remove(t.mesh);
				t.mesh.geometry.dispose();
			}
		}
		this.tiles.clear();
		this.pending.clear();
		this.queue = [];
		this.arrived = [];
	}
}
