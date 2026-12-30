// The sea: a large plane at sea level that follows the camera. Waves are two drifting layers of
// a small wave picture made at start; the colour depends on the depth, read from a coarse map
// of the sea floor that a terrain worker prepares around the camera.
import * as THREE from './three/three.module.js';
import { ATMO_UNIFORMS, ATMO_GLSL } from './atmosphere.js';
import { SHADOW_UNIFORMS, SHADOW_GLSL } from './shadows.js';

// a tileable picture of wave slopes (value noise on a wrapping lattice)
function waveTexture(n = 256) {
	const P = 32;
	const lat = new Float32Array(P * P);
	for (let i = 0; i < P * P; i++) lat[i] = Math.random();
	const hgt = new Float32Array(n * n);
	for (let o = 0; o < 4; o++) {
		const f = 2 ** o;
		const amp = 0.5 ** o;
		for (let y = 0; y < n; y++) {
			for (let x = 0; x < n; x++) {
				const u = (x / n) * (P / 4) * f, v = (y / n) * (P / 4) * f;
				const iu = Math.floor(u), iv = Math.floor(v);
				const fu = u - iu, fv = v - iv;
				const su = fu * fu * (3 - 2 * fu), sv = fv * fv * (3 - 2 * fv);
				const g = (a, b) => lat[((b % P + P) % P) * P + ((a % P + P) % P)];
				const val = (g(iu, iv) * (1 - su) + g(iu + 1, iv) * su) * (1 - sv) + (g(iu, iv + 1) * (1 - su) + g(iu + 1, iv + 1) * su) * sv;
				hgt[y * n + x] += val * amp;
			}
		}
	}
	const data = new Uint8Array(n * n * 4);
	for (let y = 0; y < n; y++) {
		for (let x = 0; x < n; x++) {
			const dx = hgt[y * n + ((x + 1) % n)] - hgt[y * n + ((x - 1 + n) % n)];
			const dy = hgt[((y + 1) % n) * n + x] - hgt[((y - 1 + n) % n) * n + x];
			data[(y * n + x) * 4] = Math.max(0, Math.min(255, 128 + dx * 160));
			data[(y * n + x) * 4 + 1] = Math.max(0, Math.min(255, 128 + dy * 160));
			data[(y * n + x) * 4 + 2] = 255;
			data[(y * n + x) * 4 + 3] = 255;
		}
	}
	const t = new THREE.DataTexture(data, n, n, THREE.RGBAFormat);
	t.wrapS = t.wrapT = THREE.RepeatWrapping;
	t.generateMipmaps = true;
	t.minFilter = THREE.LinearMipmapLinearFilter;
	t.magFilter = THREE.LinearFilter;
	t.needsUpdate = true;
	return t;
}

// the sea: a disc around the camera, with rings closer together near the middle, so it can bend
// with the round planet right up to the horizon
function seaDisc(R, rings = 44, segs = 72) {
	const pos = [0, 0, 0];
	const idx = [];
	for (let i = 1; i <= rings; i++) {
		const r = R * Math.pow(i / rings, 2.4);
		for (let j = 0; j < segs; j++) {
			const a = (j / segs) * Math.PI * 2;
			pos.push(Math.cos(a) * r, 0, Math.sin(a) * r);
		}
	}
	for (let j = 0; j < segs; j++) idx.push(0, 1 + ((j + 1) % segs), 1 + j);
	for (let i = 1; i < rings; i++) {
		const a0 = 1 + (i - 1) * segs, b0 = 1 + i * segs;
		for (let j = 0; j < segs; j++) {
			const j1 = (j + 1) % segs;
			idx.push(a0 + j, a0 + j1, b0 + j, a0 + j1, b0 + j1, b0 + j);
		}
	}
	const g = new THREE.BufferGeometry();
	g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
	g.setIndex(idx);
	return g;
}

export class Water {
	constructor(scene, planet, wl) {
		this.wl = wl;
		const c = planet.col;
		this.hmapN = 256;
		this.hmapSpan = 12000;
		this.hmapTex = new THREE.DataTexture(new Uint16Array(this.hmapN * this.hmapN).fill(THREE.DataUtils.toHalfFloat(-1000)), this.hmapN, this.hmapN, THREE.RedFormat, THREE.HalfFloatType);
		this.hmapTex.minFilter = this.hmapTex.magFilter = THREE.LinearFilter;
		this.hmapTex.needsUpdate = true;
		this.hmapC = new THREE.Vector2(1e9, 1e9);
		this.mat = new THREE.ShaderMaterial({
			uniforms: {
				...ATMO_UNIFORMS,
				...SHADOW_UNIFORMS,
				uWave: { value: waveTexture() },
				uHmap: { value: this.hmapTex },
				uHmapC: { value: new THREE.Vector3(1e9, 1e9, this.hmapSpan) },
				uDeep: { value: new THREE.Color(c.water) },
				uShal: { value: new THREE.Color(c.shal) },
				uWl: { value: wl },
				uFloorD: { value: null },   // distance to the ground behind each pixel (main.js)
				uRes: { value: new THREE.Vector2(1, 1) },
				uKindW: { value: new THREE.Vector3(+planet.lava > 0.5 ? 1 : 0, +planet.ice > 0.5 ? 1 : 0, +planet.calm > 0.5 ? 1 : 0) }, // lava, ice, calm
			},
			vertexShader: /* glsl */ `
				varying vec3 vRel;
				varying vec2 vPa;
				void main() {
					vec4 wp = modelMatrix * vec4(position, 1.0);
					vRel = wp.xyz - cameraPosition;
					vPa = wp.xz + uOrigin;
					wp.y -= dot(vRel.xz, vRel.xz) * uInvR2;   // the round planet
					gl_Position = projectionMatrix * viewMatrix * wp;
				}`.replace('void main', 'uniform vec2 uOrigin;\nuniform float uInvR2;\nvoid main'),
			fragmentShader: /* glsl */ `
				precision highp float;
				${ATMO_GLSL}
				${SHADOW_GLSL}
				uniform sampler2D uWave;
				uniform sampler2D uHmap;
				uniform vec3 uHmapC;
				uniform vec3 uDeep;
				uniform vec3 uShal;
				uniform float uWl;
				uniform sampler2D uFloorD;
				uniform vec2 uRes;
				uniform vec3 uKindW;
				float wh(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
				float wn(vec2 p) {
					vec2 i = floor(p), f = fract(p);
					vec2 u = f * f * (3.0 - 2.0 * f);
					return mix(mix(wh(i), wh(i + vec2(1, 0)), u.x), mix(wh(i + vec2(0, 1)), wh(i + vec2(1, 1)), u.x), u.y);
				}
				varying vec3 vRel;
				varying vec2 vPa;
				void main() {
					float dist = length(vRel);
					vec3 v = vRel / dist;
					// waves: two layers drifting in different directions, calmer far away
					vec2 w1 = texture(uWave, vPa / 61.0 + vec2(uTime * 0.011, uTime * 0.006)).rg * 2.0 - 1.0;
					vec2 w2 = texture(uWave, vPa / 23.0 + vec2(-uTime * 0.017, uTime * 0.013)).rg * 2.0 - 1.0;
					float calm = 1.0 / (1.0 + dist * 0.0015) * (uKindW.z > 0.5 ? 0.25 : 1.0) * (uKindW.y > 0.5 ? 0.05 : 1.0);
					vec2 g = (w1 * 0.6 + w2 * 0.4) * 0.22 * calm;
					vec3 n = normalize(vec3(g.x, 1.0, g.y));
					// depth: how far the sea floor is behind the surface, along the view (exact at the shore),
					// turned into a vertical depth; beyond the drawn ground the coarse sea-floor map
					// the height above the sea of the ground seen at this pixel (written by the ground itself):
					// above the sea the ground is in front of the water; below, it is the depth of the sea
					float hg = texture(uFloorD, gl_FragCoord.xy / uRes).r;
					if (hg > 0.0) discard;
					float depth;
					if (hg > -8000.0) {
						depth = -hg;
					} else {
						vec2 uv = (vPa - uHmapC.xy) / uHmapC.z + 0.5;
						float floorH = (uv.x > 0.0 && uv.x < 1.0 && uv.y > 0.0 && uv.y < 1.0) ? texture(uHmap, uv).r : uWl - 60.0;
						depth = max(uWl - floorH, 0.0);
					}
					vec3 body = mix(uShal * 0.75, uDeep * 0.35, smoothstep(0.5, 18.0, depth));
					float day = dayK();
					float sh = 1.0 - cloudShadow(vPa, uWl);
					// shadows of the ship and of the mountains on the sea
					float wRT;
					float rtS = shadowRT(uCam + vRel - vec3(0.0, dot(vRel.xz, vRel.xz) * uInvR2, 0.0), max(uSun.y, 0.05), wRT);
					sh *= mix(1.0, rtS, wRT);
					vec3 lit = body * (uSkyZ * 0.5 * (0.15 + 0.85 * day) + uSunCol * max(uSun.y, 0.0) * 1.2 * sh);
					// the sky in the water, stronger at a grazing look (Fresnel)
					vec3 r = reflect(v, n);
					r.y = abs(r.y);
					float fr = 0.02 + 0.98 * pow(1.0 - max(dot(-v, n), 0.0), 5.0);
					lit = mix(lit, skyColor(r), fr);
					// the sun glitter
					float spec = pow(max(dot(r, uSun), 0.0), 600.0) * 60.0 + pow(max(dot(r, uSun), 0.0), 60.0) * 0.6;
					lit += uSunCol * spec * sh * smoothstep(0.0, 0.08, uSun.y);
					// foam along the shore
					float foam = (1.0 - smoothstep(0.0, 1.4, depth)) * (0.55 + 0.45 * w1.x) * (1.0 - smoothstep(1500.0, 5000.0, dist));
					lit = mix(lit, vec3(0.9) * (0.2 + 0.8 * day), clamp(foam, 0.0, 1.0) * 0.7);
					if (uKindW.x > 0.5) {
						// a sea of lava: a dark crust, broken by glowing cracks that slowly move
						vec2 q = vPa / 90.0;
						float n1 = wn(q + vec2(uTime * 0.01, 0.0)) * 0.6 + wn(q * 2.7 - vec2(0.0, uTime * 0.015)) * 0.3 + wn(q * 7.1) * 0.1;
						float cr = 1.0 - smoothstep(0.02, 0.1, abs(n1 - 0.5));
						float hot = smoothstep(0.55, 0.85, wn(vPa / 400.0 + 3.0));
						vec3 crust = vec3(0.035, 0.022, 0.018) * (uSkyZ * 0.5 + uSunCol * max(uSun.y, 0.0));
						lit = crust + vec3(1.0, 0.3, 0.05) * (cr * 3.0 + hot * 0.9) * (1.0 - smoothstep(3000.0, 12000.0, dist) * 0.6);
						lit += uSunCol * spec * 0.15 * sh;
					} else if (uKindW.y > 0.5) {
						// frozen sea: pale ice, cracks, a soft sheen of the sky
						vec2 q = vPa / 60.0;
						float cr = max(1.0 - smoothstep(0.0, 0.012, abs(wn(q) - 0.5)), 1.0 - smoothstep(0.0, 0.012, abs(wn(q * 2.3 + 4.0) - 0.5)));
						vec3 ice = mix(uShal, vec3(0.9, 0.95, 1.0), 0.45) * (0.9 + 0.2 * wn(vPa / 23.0));
						ice = mix(ice, uDeep * 0.7, cr * 0.22 * (1.0 - smoothstep(300.0, 1500.0, dist)));
						float ndl = max(uSun.y, 0.0);
						lit = ice * (uSkyZ * 0.55 * (0.15 + 0.85 * day) + uSunCol * ndl * 2.2 * sh);
						lit = mix(lit, skyColor(r), fr * 0.6);
						lit += uSunCol * pow(max(dot(r, uSun), 0.0), 40.0) * 0.4 * sh;
					}
					lit = applyFog(lit, vRel, dist);
					gl_FragColor = vec4(lit, 1.0);
				}`,
			depthFunc: THREE.AlwaysDepth,   // the ground's own height decides (see hg above); the ship comes after
		});
		this.mesh = new THREE.Mesh(seaDisc(330000), this.mat);
		this.mesh.position.y = wl;
		this.mesh.frustumCulled = false;
		this.mesh.layers.set(1);    // drawn in a second step, after the ground (main.js)
		scene.add(this.mesh);
	}

	// follows the camera; asks for a new sea-floor map when the camera has moved far
	update(cam, origin, planetMsg) {
		this.mesh.position.set(cam.x, this.wl, cam.z);
		const ax = origin.x + cam.x, az = origin.y + cam.z;
		if (!this._asked && Math.hypot(ax - this.hmapC.x, az - this.hmapC.y) > this.hmapSpan * 0.2) {
			this._asked = true;
			const cx = Math.round(ax / 100) * 100, cz = Math.round(az / 100) * 100;
			const w = new Worker(new URL('./terrain-worker.js', import.meta.url), { type: 'module' });
			w.onmessage = (e) => {
				if (e.data.type !== 'hmap') return;
				const hd = this.hmapTex.image.data;
				for (let i = 0; i < hd.length; i++) hd[i] = THREE.DataUtils.toHalfFloat(e.data.hmap[i]);
				this.hmapTex.needsUpdate = true;
				this.hmapC.set(cx, cz);
				this.mat.uniforms.uHmapC.value.set(cx, cz, this.hmapSpan);
				this._asked = false;
				w.terminate();
			};
			w.postMessage(planetMsg);
			w.postMessage({ type: 'hmap', id: 1, cx, cz, span: this.hmapSpan, n: this.hmapN });
		}
	}
}
