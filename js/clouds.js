// Cumulus clouds, ray marched in a small picture (a third of the screen each side) and built up
// over several frames: each frame shifts where the rays start (blue noise), and the result is
// blended with the previous frames, carried along with the camera. So the clouds come out
// smooth, without grain, for a small cost. The cover is a map shared with the shadows on the
// ground, so every cloud sits over its shadow.
import * as THREE from './three/three.module.js';
import { ATMO_UNIFORMS, ATMO_GLSL } from './atmosphere.js';

const FULL_TRI = new THREE.BufferGeometry();
FULL_TRI.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));

export function fullscreen(mat) {
	const m = new THREE.Mesh(FULL_TRI, mat);
	m.frustumCulled = false;
	return m;
}

// inverted Worley noise, tileable, in a 3D texture: the round billows of the cumulus
function worley3D(n, cells) {
	const pts = new Float32Array(cells * cells * cells * 3);
	for (let i = 0; i < pts.length; i++) pts[i] = Math.random();
	const data = new Uint8Array(n * n * n);
	const cs = n / cells;
	for (let z = 0; z < n; z++) {
		for (let y = 0; y < n; y++) {
			for (let x = 0; x < n; x++) {
				const px = x / cs, py = y / cs, pz = z / cs;
				const ix = Math.floor(px), iy = Math.floor(py), iz = Math.floor(pz);
				let best = 9;
				for (let dz = -1; dz <= 1; dz++) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
					const cx = ix + dx, cy = iy + dy, cz = iz + dz;
					const wx = (cx % cells + cells) % cells, wy = (cy % cells + cells) % cells, wz = (cz % cells + cells) % cells;
					const k = ((wz * cells + wy) * cells + wx) * 3;
					const ddx = cx + pts[k] - px, ddy = cy + pts[k + 1] - py, ddz = cz + pts[k + 2] - pz;
					best = Math.min(best, ddx * ddx + ddy * ddy + ddz * ddz);
				}
				data[(z * n + y) * n + x] = Math.max(0, Math.min(255, (1 - Math.sqrt(best) * 1.15) * 255));
			}
		}
	}
	const t = new THREE.Data3DTexture(data, n, n, n);
	t.format = THREE.RedFormat;
	t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping;
	t.minFilter = t.magFilter = THREE.LinearFilter;
	t.unpackAlignment = 1;
	t.needsUpdate = true;
	return t;
}

const COVER_FRAG = /* glsl */ `
precision highp float;
uniform vec2 uC;
uniform float uSpan;
uniform vec2 uSeed;
varying vec2 vUv;
float h12(vec2 p) {
	vec3 q = fract(vec3(p.xyx) * 0.1031);
	q += dot(q, q.yzx + 33.33);
	return fract((q.x + q.y) * q.z);
}
float vn(vec2 p) {
	vec2 i = floor(p), f = fract(p);
	vec2 u = f * f * (3.0 - 2.0 * f);
	return mix(mix(h12(i), h12(i + vec2(1, 0)), u.x), mix(h12(i + vec2(0, 1)), h12(i + vec2(1, 1)), u.x), u.y);
}
void main() {
	vec2 q = uC + (vUv - 0.5) * uSpan + uSeed;
	float c = vn(q * 0.00042) * 0.6 + vn(q * 0.0011 + 3.3) * 0.28 + vn(q * 0.0029 + 7.1) * 0.12;
	gl_FragColor = vec4(c, c, c, 1.0);
}`;

const MARCH_FRAG = /* glsl */ `
precision highp float;
precision highp sampler3D;
${ATMO_GLSL}
uniform sampler2D uDepth;
uniform sampler2D uHist;
uniform sampler2D uBlue;
uniform sampler3D uNoise;
uniform mat4 uInvProj;
uniform mat4 uInvView;
uniform mat4 uPrevVP;
uniform vec3 uCamRel;      // camera, relative to the floating origin
uniform vec2 uRes;
uniform float uFrame;
uniform float uBase;
uniform float uTop;
uniform float uSteps;
uniform float uHistOk;
uniform vec2 uKab;         // cover thresholds
uniform float uStorm;      // 0 fair weather .. 1 storm: darker, heavier clouds
uniform float uNear;
uniform float uFar;
in vec2 vUv;
layout(location = 0) out vec4 oCol;
layout(location = 1) out vec4 oDist;

float cover(vec2 pa) {
	vec2 uv = (pa + uWind - uCloudMapC.xy) / uCloudMapC.z + 0.5;
	// outside the map there are no clouds (its edge must not be stretched to the horizon)
	float inside = smoothstep(0.0, 0.04, min(min(uv.x, uv.y), min(1.0 - uv.x, 1.0 - uv.y)));
	return texture(uCloudMap, uv).r * inside;
}

// density 0..1 at an absolute point; fine adds small billows (near the camera)
float dens(vec3 pa, float fine, out float hn) {
	hn = 0.0;
	// the round planet: far away the cloud layer is lower
	vec2 dq = pa.xz - (uCamRel.xz + uOrigin);
	pa.y += dot(dq, dq) * uInvR2;
	float c = cover(pa.xz);
	if (c < uKab.x - 0.03) return 0.0;
	float k = smoothstep(uKab.x - 0.03, uKab.y, c);
	float kh = clamp((c - uKab.x + 0.03) / 0.26, 0.0, 1.0);
	float top = uBase + 110.0 + (uTop - uBase - 110.0) * pow(kh, 1.25);
	hn = (pa.y - uBase) / (top - uBase);
	if (hn <= 0.0 || hn >= 1.0) return 0.0;
	float shape = smoothstep(0.0, 0.05, hn) * (1.0 - smoothstep(0.45, 1.0, hn)) * k;
	vec3 w = (pa + vec3(uWind.x, 0.0, uWind.y) + vec3(uTime * 1.5, -uTime * 0.6, uTime * 0.9)) / 1100.0;
	float n = texture(uNoise, w).r * 0.62 + texture(uNoise, w * 2.13 + 0.31).r * 0.38;
	if (fine > 0.0) n -= (1.0 - texture(uNoise, w * 6.3 + 0.71).r) * 0.16 * fine * (0.5 + hn);
	float d = shape - (1.0 - n) * (0.52 + 0.38 * hn) + 0.06 * kh;
	return clamp(d * mix(3.2, 5.5, fine), 0.0, 1.0);
}

void main() {
	vec2 uv = vUv;
	// the view ray, and how far the scene is along it
	vec4 vv = uInvProj * vec4(uv * 2.0 - 1.0, 1.0, 1.0);
	vec3 dv = normalize(vv.xyz / vv.w);
	vec3 dir = normalize((uInvView * vec4(dv, 0.0)).xyz);
	float z = texture(uDepth, uv).r;
	vec4 sp = uInvProj * vec4(uv * 2.0 - 1.0, z * 2.0 - 1.0, 1.0);
	float sceneD = z >= 0.99999 ? 1e7 : length(sp.xyz / sp.w);
	vec3 ro = uCamRel;
	vec3 roA = ro + vec3(uOrigin.x, 0.0, uOrigin.y);
	float t0 = 0.0, t1 = 0.0;
	// seen from high up the clouds go much further
	float hc = max(ro.y - uTop, 0.0);
	float maxT = 34000.0 + hc * 3.0;
	if (abs(dir.y) > 1e-4) {
		float ta = (uBase - ro.y) / dir.y, tb = (uTop - ro.y) / dir.y;
		t0 = max(min(ta, tb), 0.0);
		t1 = min(max(ta, tb), maxT);
	} else if (ro.y > uBase && ro.y < uTop) {
		t1 = maxT;
	}
	t1 = min(t1, sceneD);
	vec3 col = vec3(0.0);
	float T = 1.0;
	float tw = 0.0, ww = 0.0;
	if (t1 > t0) {
		float len = t1 - t0;
		float ds = clamp(len / uSteps, 12.0, 260.0);
		// blue noise shifted to a new place each frame (R2 sequence): the grain changes every frame
		// in an even way, and adding up the frames removes it
		vec2 sh = floor(fract(vec2(0.7548776662, 0.5698402910) * uFrame) * 64.0);
		float bn = texture(uBlue, (gl_FragCoord.xy + sh) / 64.0).r;
		float jit = fract(bn + uFrame * 0.61803398875);
		float t = t0 + ds * jit;
		float mu = dot(dir, uSun);
		float ph = mix(hgPhase(mu, 0.6), hgPhase(mu, -0.2), 0.35);
		float day = dayK();
		float sunup = smoothstep(-0.06, 0.08, uSun.y);
		// sky light inside a cloud is light bounced many times: nearly white, a little blue
		vec3 ambTop = mix(uSkyZ, vec3(0.92, 0.95, 1.0), 0.6) * 0.9 * (0.12 + 0.88 * day) * (1.0 - 0.45 * uStorm);
		vec3 ambBot = mix(uSkyH, vec3(0.8, 0.82, 0.85), 0.5) * 0.45 * (0.12 + 0.88 * day) * (1.0 - 0.75 * uStorm);
		bool fino = false; // false: long strides through clear air; true: short ones near a cloud
		int vuoti = 0;
		for (int i = 0; i < 128; i++) {
			if (float(i) >= uSteps * 2.6 || t > t1 || T < 0.03) break;
			float dsi = max(10.0, min(ds * (1.0 + t / 9000.0), 14.0 + t * 0.03));
			vec3 p = roA + dir * t;
			float hn;
			float fine = 1.0 - smoothstep(1500.0, 6000.0, t);
			float d = dens(p, fine, hn);
			if (d > 0.002 && !fino) {
				// just met a cloud: go back and cross its edge in short steps (no terraces)
				fino = true;
				vuoti = 0;
				t = max(t - dsi * 1.6, t0) + dsi * 0.6 * jit;
				continue;
			}
			if (d > 0.002) {
				vuoti = 0;
				// light towards the sun: three growing steps
				float od = 0.0;
				float sl = 60.0;
				vec3 lp = p;
				for (int j = 0; j < 3; j++) {
					lp += uSun * sl;
					float h2;
					od += dens(lp, 0.0, h2) * sl;
					sl *= 2.4;
				}
				float st = 0.05 * od;
				float beer = exp(-st) + 0.35 * exp(-st * 0.22) + 0.18 * exp(-st * 0.05);
				float powder = 1.0 - exp(-st * 2.0 - 0.15);
				vec3 L = uSunCol * sunup * beer * mix(1.0, powder, 0.6) * ph * 9.0;
				vec3 A = mix(ambBot, ambTop, smoothstep(0.0, 0.8, hn)) * (0.4 + 0.6 * hn);
				float e = exp(-0.05 * d * dsi * 0.6);
				col += T * (L + A) * (1.0 - e);
				tw += t * T * (1.0 - e);
				ww += T * (1.0 - e);
				T *= e;
				t += dsi * 0.6;
			} else if (fino) {
				t += dsi * 0.6;
				if (++vuoti > 4) fino = false;
			} else {
				t += dsi * 1.6;
			}
		}
	}
	float a = 1.0 - T;
	float dist = ww > 1e-4 ? tw / ww : (t1 > t0 ? 0.5 * (t0 + t1) : 30000.0);
	// far clouds sink into the haze
	vec3 rel = dir * dist;
	if (a > 1e-3) col = applyFog(col / a, rel, dist) * a;
	float far = 1.0 - smoothstep(16000.0 + hc * 0.8, 32000.0 + hc * 2.2, dist);
	col *= far;
	a *= far;
	vec4 cur = vec4(col, a);
	// a value that is not a number must never get into the frames that are reused
	if (any(isnan(cur)) || any(isinf(cur))) cur = vec4(0.0);
	// with the previous frames, carried along with the camera
	vec4 pc = uPrevVP * vec4(ro + dir * min(dist, maxT), 1.0);
	vec2 puv = pc.xy / pc.w * 0.5 + 0.5;
	float k = 0.14;
	if (uHistOk > 0.5 && pc.w > 0.0 && all(greaterThan(puv, vec2(0.0))) && all(lessThan(puv, vec2(1.0)))) {
		vec4 h = texture(uHist, puv);
		if (!(any(isnan(h)) || any(isinf(h)))) {
			// the old frames may not stray far from what this frame sees here: no trails at speed
			float lim = 0.2 + 0.3 * cur.a;
			h = clamp(h, cur - vec4(lim), cur + vec4(lim));
			cur = mix(h, cur, k);
		}
	}
	oCol = cur;
	oDist = vec4(sceneD, 0.0, 0.0, 1.0);
}`;

export class Clouds {
	constructor(renderer, planet) {
		this.r = renderer;
		this.P = planet;
		this.on = (+planet.clouds > 0.01) && (+planet.atm > 0.3) && !(+planet.gas > 0.5);
		const cov = Math.min(+planet.clouds, 0.38);
		this.kab = new THREE.Vector2(0.62 - cov * 0.42, 0.78 - cov * 0.35);
		ATMO_UNIFORMS.uCloudCov.value = this.on ? cov : 0;
		this.base = 1400;
		this.top = this.base + 1180;
		// cover map
		this.covRT = new THREE.WebGLRenderTarget(1024, 1024, { type: THREE.HalfFloatType, depthBuffer: false });
		this.covRT.texture.minFilter = this.covRT.texture.magFilter = THREE.LinearFilter;
		this.covMat = new THREE.ShaderMaterial({
			uniforms: { uC: { value: new THREE.Vector2() }, uSpan: { value: 80000 }, uSeed: { value: new THREE.Vector2(Math.random() * 5000, Math.random() * 5000) } },
			vertexShader: 'varying vec2 vUv; void main(){ vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }',
			fragmentShader: COVER_FRAG,
			depthTest: false,
			depthWrite: false,
		});
		this.covScene = new THREE.Scene();
		this.covScene.add(fullscreen(this.covMat));
		this.covC = new THREE.Vector2(1e12, 0);
		ATMO_UNIFORMS.uCloudMap.value = this.covRT.texture;
		this.ocam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
		// march
		const blueBytes = planet.blue;
		this.blue = new THREE.DataTexture(blueBytes, 64, 64, THREE.RedFormat);
		this.blue.wrapS = this.blue.wrapT = THREE.RepeatWrapping;
		this.blue.needsUpdate = true;
		this.noise = worley3D(64, 6);
		this.marchMat = new THREE.ShaderMaterial({
			glslVersion: THREE.GLSL3,
			uniforms: {
				...ATMO_UNIFORMS,
				uDepth: { value: null },
				uHist: { value: null },
				uBlue: { value: this.blue },
				uNoise: { value: this.noise },
				uInvProj: { value: new THREE.Matrix4() },
				uInvView: { value: new THREE.Matrix4() },
				uPrevVP: { value: new THREE.Matrix4() },
				uCamRel: { value: new THREE.Vector3() },
				uRes: { value: new THREE.Vector2() },
				uFrame: { value: 0 },
				uBase: { value: this.base },
				uTop: { value: this.top },
				uSteps: { value: 44 },
				uHistOk: { value: 0 },
				uKab: { value: this.kab },
				uStorm: { value: 0 },
				uNear: { value: 1 },
				uFar: { value: 1 },
			},
			vertexShader: 'out vec2 vUv; void main(){ vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }',
			fragmentShader: MARCH_FRAG,
			depthTest: false,
			depthWrite: false,
		});
		this.marchScene = new THREE.Scene();
		this.marchScene.add(fullscreen(this.marchMat));
		this.rts = [null, null];
		this.cur = 0;
		this.frame = 0;
		this.prevVP = new THREE.Matrix4();
		this.scale = 0.42;
		this.steps = 44;
	}

	_targets(w, h) {
		const W = Math.max(64, Math.round(w * this.scale)), Hh = Math.max(64, Math.round(h * this.scale));
		if (this.rts[0] && this.rts[0].width === W && this.rts[0].height === Hh) return;
		for (let i = 0; i < 2; i++) {
			if (this.rts[i]) this.rts[i].dispose();
			this.rts[i] = new THREE.WebGLRenderTarget(W, Hh, { type: THREE.HalfFloatType, depthBuffer: false, count: 2 });
			for (const t of this.rts[i].textures) t.minFilter = t.magFilter = THREE.LinearFilter;
		}
		this.marchMat.uniforms.uHistOk.value = 0;
	}

	// the cover map: drawn again around the camera when it has moved far
	// the weather: how much of the sky is covered (0..1) and how stormy
	setWeather(cov, storm) {
		if (!this.on) return;
		this.kab.set(0.62 - cov * 0.42, 0.78 - cov * 0.35);
		ATMO_UNIFORMS.uCloudCov.value = cov;
		this.marchMat.uniforms.uStorm.value = storm;
	}

	updateCover(ax, az, alt = 0) {
		// high up the map covers more ground (and is coarser)
		const span = Math.min(80000 + Math.max(alt - 4000, 0) * 6, 260000);
		const cur = this.covSpan || 80000;
		if (Math.hypot(ax - this.covC.x, az - this.covC.y) < cur / 8 && Math.abs(span - cur) < cur * 0.15) return;
		this.covSpan = span;
		this.covMat.uniforms.uSpan.value = span;
		this.covC.set(Math.round(ax), Math.round(az));
		this.covMat.uniforms.uC.value.copy(this.covC);
		const old = this.r.getRenderTarget();
		this.r.setRenderTarget(this.covRT);
		this.r.render(this.covScene, this.ocam);
		this.r.setRenderTarget(old);
		ATMO_UNIFORMS.uCloudMapC.value.set(this.covC.x, this.covC.y, span);
	}

	render(camera, depthTex, w, h) {
		if (!this.on) return null;
		this._targets(w, h);
		const u = this.marchMat.uniforms;
		const dst = this.rts[this.cur], src = this.rts[1 - this.cur];
		u.uDepth.value = depthTex;
		u.uHist.value = src.textures[0];
		u.uInvProj.value.copy(camera.projectionMatrixInverse);
		u.uInvView.value.copy(camera.matrixWorld);
		u.uPrevVP.value.copy(this.prevVP);
		u.uCamRel.value.copy(camera.position);
		u.uRes.value.set(dst.width, dst.height);
		u.uFrame.value = this.frame++;
		u.uSteps.value = this.steps;
		this.r.setRenderTarget(dst);
		this.r.render(this.marchScene, this.ocam);
		u.uHistOk.value = 1;
		this.prevVP.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
		this.cur = 1 - this.cur;
		return dst;
	}

	// the floating origin moved: the previous frames are in the old coordinates
	shifted(dx, dz) {
		const m = new THREE.Matrix4().makeTranslation(dx, 0, dz);
		this.prevVP.multiply(m);
	}
}
