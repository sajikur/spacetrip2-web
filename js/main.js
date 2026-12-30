// Spacetrip, web prototype: one planet, flight, sky, sun, clouds, sea. Ideato da Mario Spiezio.
import * as THREE from './three/three.module.js';
import { Heights } from './noise.js';
import { ATMO_UNIFORMS, makeSky } from './atmosphere.js';
import { Terrain } from './terrain.js';
import { Water } from './water.js';
import { Clouds, fullscreen } from './clouds.js';
import { makeShip, EXHAUST } from './ship.js';
import { SunShadow } from './shadows.js';
import { Scatter } from './scatter.js';
import { World } from './events.js';
import { Trip } from './trip.js';
import { gate } from './license.js';
import { Sound } from './audio.js';
import { Flight, ChaseCam } from './flight.js';

const $ = (id) => document.getElementById(id);
const status = (t) => { $('load-msg').textContent = t; };

// ------------------------------------------------------------------ the photographs of the ground
async function loadLayers(names, size, srgb) {
	const data = new Uint8Array(size * size * 4 * names.length);
	const means = [];
	const cv = new OffscreenCanvas(size, size);
	const cx = cv.getContext('2d', { willReadFrequently: true });
	for (let i = 0; i < names.length; i++) {
		const blob = await (await fetch(names[i])).blob();
		const bmp = await createImageBitmap(blob);
		cx.drawImage(bmp, 0, 0, size, size);
		const px = cx.getImageData(0, 0, size, size).data;
		data.set(px, i * size * size * 4);
		// average colour in linear light (to tone the photograph to the planet's palette)
		let r = 0, g = 0, b = 0;
		const lin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
		for (let k = 0; k < px.length; k += 64) { r += lin(px[k]); g += lin(px[k + 1]); b += lin(px[k + 2]); }
		const n = px.length / 64;
		means.push(new THREE.Color(r / n, g / n, b / n));
	}
	const t = new THREE.DataArrayTexture(data, size, size, names.length);
	t.format = THREE.RGBAFormat;
	t.wrapS = t.wrapT = THREE.RepeatWrapping;
	t.generateMipmaps = true;
	t.minFilter = THREE.LinearMipmapLinearFilter;
	t.magFilter = THREE.LinearFilter;
	t.anisotropy = 4;
	if (srgb) t.colorSpace = THREE.SRGBColorSpace;
	t.needsUpdate = true;
	return { tex: t, means };
}

// ------------------------------------------------------------------ the picture: scene, clouds, final
const COMPOSE_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D tScene;
uniform sampler2D tDepth;
uniform sampler2D tCloud;
uniform sampler2D tCloudD;
uniform vec2 uCloudRes;
uniform float uCloudOn;
uniform mat4 uInvProj;
uniform vec2 uTexel;
uniform float uSharp;
uniform float uExposure;
varying vec2 vUv;
vec3 aces(vec3 x) {
	return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}
float sceneDist(vec2 uv) {
	float z = texture2D(tDepth, uv).r;
	if (z >= 0.99999) return 1e7;
	vec4 p = uInvProj * vec4(uv * 2.0 - 1.0, z * 2.0 - 1.0, 1.0);
	return length(p.xyz / p.w);
}
float lum(vec3 c) {
	c = c / (1.0 + c);
	return dot(c, vec3(0.299, 0.587, 0.114));
}
// FXAA (the light version): smooths the stair steps along edges
vec3 fxaa(vec2 uv, vec2 px) {
	vec3 nw = texture2D(tScene, uv + vec2(-1.0, -1.0) * px).rgb;
	vec3 ne = texture2D(tScene, uv + vec2(1.0, -1.0) * px).rgb;
	vec3 sw = texture2D(tScene, uv + vec2(-1.0, 1.0) * px).rgb;
	vec3 se = texture2D(tScene, uv + vec2(1.0, 1.0) * px).rgb;
	vec3 m = texture2D(tScene, uv).rgb;
	float lnw = lum(nw), lne = lum(ne), lsw = lum(sw), lse = lum(se), lm = lum(m);
	float lmin = min(lm, min(min(lnw, lne), min(lsw, lse)));
	float lmax = max(lm, max(max(lnw, lne), max(lsw, lse)));
	if (lmax - lmin < max(0.03, lmax * 0.1)) return m;
	vec2 dir = vec2(-((lnw + lne) - (lsw + lse)), (lnw + lsw) - (lne + lse));
	float red = max((lnw + lne + lsw + lse) * 0.03125, 1.0 / 128.0);
	float rcp = 1.0 / (min(abs(dir.x), abs(dir.y)) + red);
	dir = clamp(dir * rcp, vec2(-8.0), vec2(8.0)) * px;
	vec3 a = 0.5 * (texture2D(tScene, uv + dir * (1.0 / 3.0 - 0.5)).rgb + texture2D(tScene, uv + dir * (2.0 / 3.0 - 0.5)).rgb);
	vec3 b = a * 0.5 + 0.25 * (texture2D(tScene, uv - dir * 0.5).rgb + texture2D(tScene, uv + dir * 0.5).rgb);
	float lb = lum(b);
	return (lb < lmin || lb > lmax) ? a : b;
}
void main() {
	vec3 c = fxaa(vUv, uTexel);
	if (uCloudOn > 0.5) {
		// the clouds are smaller: four neighbours, each counted by how close its scene depth is
		float d = sceneDist(vUv);
		vec2 p = vUv * uCloudRes - 0.5;
		vec2 i = floor(p);
		vec2 f = p - i;
		vec4 acc = vec4(0.0);
		float ws = 0.0;
		for (int y = 0; y < 2; y++) {
			for (int x = 0; x < 2; x++) {
				vec2 q = (i + vec2(float(x), float(y)) + 0.5) / uCloudRes;
				vec4 cc = texture2D(tCloud, q);
				float dd = texture2D(tCloudD, q).r;
				float bw = (x == 0 ? 1.0 - f.x : f.x) * (y == 0 ? 1.0 - f.y : f.y);
				float w = bw / (1e-3 + abs(log(max(dd, 0.1)) - log(max(d, 0.1))) * 6.0) + 1e-5;
				acc += cc * w;
				ws += w;
			}
		}
		vec4 cl = acc / ws;
		if (!(any(isnan(cl)) || any(isinf(cl)))) c = c * (1.0 - clamp(cl.a, 0.0, 1.0)) + max(cl.rgb, vec3(0.0));
	}
	if (any(isnan(c)) || any(isinf(c))) c = vec3(0.0);
	c = aces(c * uExposure);
	c = pow(c, vec3(1.0 / 2.2));
	// a little dither against banding in the sky
	float dn = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
	gl_FragColor = vec4(c + dn / 255.0, 1.0);
}`;

// ------------------------------------------------------------------ start
async function start() {
	const canvas = $('c');
	const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', alpha: false, stencil: false, depth: true });
	renderer.info.autoReset = false;
	renderer.setPixelRatio(1);
	renderer.autoClear = true;
	// the ship's own shadows (wings on the hull…): the renderer's shadow map, for the ship only
	renderer.shadowMap.enabled = true;
	renderer.shadowMap.type = THREE.PCFShadowMap;
	renderer.shadowMap.autoUpdate = false;
	const gl = renderer.getContext();
	const timerExt = gl.getExtension('EXT_disjoint_timer_query_webgl2');

	// the activation of this browser comes first (as in Spacetrip2's web version)
	await gate();
	const sound = new Sound();
	status('Carico il pianeta…');
	const planets = await (await fetch('data/planets.json')).json();
	const pid = new URLSearchParams(location.search).get('p') || 'verde';
	const P = planets.find((p) => p.id === pid) || planets.find((p) => p.id === 'verde');
	P.waterOn = +P.water > -1.0;
	P.bare = +P.real > 0.5 && P.id !== 'terra' ? 1 : 0;   // a real world without life (not the Earth)
	P.blue = new Uint8Array(await (await fetch('data/blue64.bin')).arrayBuffer());
	const seed = [37.0 + Math.random() * 40, 11.0 + Math.random() * 40];
	const H = new Heights(P, seed);

	const arr0 = new URLSearchParams(location.search).get('arrivo') === '1';
	if (arr0) { $('load').style.background = '#000'; $('load').querySelector('h1').textContent = 'Iperspazio'; }
	status(arr0 ? `Verso ${P.name || P.label}…` : 'Carico le foto del terreno…');
	// which photographs each kind of world wears, in the shader's order:
	// ground, cliffs, shore, snow, patches of other ground (as in the old app)
	const PH = ['t0_erba', 't1_roccia', 't2_sabbia', 't3_neve', 't4_terra', 't5_bruciato', 't6_pietraia'];
	const lay = P.id === 'plutone' ? [6, 1, 3, 3, 1] : P.id === 'titano' ? [2, 1, 2, 3, 6]
		: P.bare ? [4, 1, 2, 3, 6] : +P.lava > 0.5 ? [5, 1, 5, 3, 1] : +P.ice > 0.5 ? [3, 1, 3, 3, 1]
		: (+P.dunes > 0.2 || P.id === 'deserto') ? [2, 1, 2, 3, 4] : P.id === 'monti' ? [0, 1, 2, 3, 6] : [0, 1, 2, 3, 4];
	const L = lay.map((i) => PH[i]);
	const cols = await loadLayers(L.map((n) => `tex/${n}_col.jpg`), 1024, true);
	const nors = await loadLayers(L.map((n) => `tex/${n}_nor.jpg`), 512, false);
	const pal = [P.col.low, P.col.rock, P.col.sand, P.col.snow, P.col.high].map((h) => new THREE.Color(h));
	const tone = [], mean = [];
	for (let i = 0; i < 5; i++) {
		const m = cols.means[i];
		const t = new THREE.Color(pal[i].r / Math.max(m.r, 1e-3), pal[i].g / Math.max(m.g, 1e-3), pal[i].b / Math.max(m.b, 1e-3));
		// rock keeps more of its own colour; bare worlds take the palette fully
		const k = P.bare ? (i === 1 ? 0.7 : 0.95) : (i === 1 ? 0.45 : 0.7);
		t.setRGB(1 + (t.r - 1) * k, 1 + (t.g - 1) * k, 1 + (t.b - 1) * k);
		tone.push(t);
		mean.push(new THREE.Color(m.r * t.r, m.g * t.g, m.b * t.b));
	}

	// palette and air of the planet
	ATMO_UNIFORMS.uSkyZ.value.set(P.col.skyZ);
	ATMO_UNIFORMS.uSkyH.value.set(P.col.skyH);
	ATMO_UNIFORMS.uSunset.value.setRGB(P.sunset[0], P.sunset[1], P.sunset[2]);
	const atm = +P.atm;
	ATMO_UNIFORMS.uAir.value = Math.min(atm, 1);
	ATMO_UNIFORMS.uFogD.value = atm < 0.1 ? 0.0 : +P.fog * 0.0055 * (+P.gas > 0.5 ? 1.4 : 1.0);
	ATMO_UNIFORMS.uEdge.value = atm < 0.1 ? 0.88 : 0.6;
	ATMO_UNIFORMS.uSunS.value = +P.sunS;
	ATMO_UNIFORMS.uSoft.value = +(P.soft || 0);
	ATMO_UNIFORMS.uRing.value = +(P.ring || 0);
	ATMO_UNIFORMS.uRingC.value.set(P.col.sand);
	ATMO_UNIFORMS.uAurora.value = +(P.aurora || 0);
	// a big body in the sky (Earth from the Moon, Jupiter, Saturn…)
	if (P.body) {
		const e = THREE.MathUtils.degToRad(+P.body.el), a = THREE.MathUtils.degToRad(+P.body.az);
		ATMO_UNIFORMS.uBodyDir.value.set(Math.cos(e) * Math.cos(a), Math.sin(e), Math.cos(e) * Math.sin(a)).normalize();
		const tilt = P.body.ring !== undefined ? +P.body.ring : (+P.body.t === 1 ? 0.4 : 0.05);
		ATMO_UNIFORMS.uBodyP.value.set(+P.body.r, +P.body.t, tilt, +P.body.vis);
	}
	// the light: one sun, two suns, or a black hole low on the horizon (on some imaginary worlds)
	const rig = { two: false, hole: false };
	const rr0 = Math.random();
	const pTwo = +P.twoSuns > 0.5 ? 0.55 : 0.16;
	const want = new URLSearchParams(location.search).get('cielo');
	if (+P.real < 0.5 && (want === 'buco' || (!want && rr0 >= pTwo && rr0 < pTwo + 0.09))) {
		rig.hole = true;
		ATMO_UNIFORMS.uSunS.value = 0;
	} else if (+P.real < 0.5 && (want === 'duesoli' || (!want && rr0 < pTwo))) {
		const cols = [[1, 0.5, 0.24], [0.72, 0.82, 1], [1, 0.86, 0.55], [1, 0.38, 0.18]];
		rig.two = true;
		rig.dAz = (Math.random() < 0.5 ? -1 : 1) * (0.07 + Math.random() * 0.1);
		rig.dEl = -0.05 + Math.random() * 0.1;
		rig.c = new THREE.Color().setRGB(...cols[Math.floor(Math.random() * cols.length)]);
		rig.i = 0.35 + Math.random() * 0.45;
		ATMO_UNIFORMS.uSun2S.value = 0.5 + Math.random() * 0.7;
	}

	const scene = new THREE.Scene();
	const camera = new THREE.PerspectiveCamera(62, 16 / 9, 1.5, 420000);
	const sky = makeSky();
	scene.add(sky);
	const sunLight = new THREE.DirectionalLight(0xffffff, 2.2);
	const hemi = new THREE.HemisphereLight(new THREE.Color(P.col.skyH), new THREE.Color(P.col.low), 0.6);
	const sun2Light = new THREE.DirectionalLight(0x000000, 2.2);
	sun2Light.layers.enableAll();
	scene.add(sun2Light);
	sunLight.layers.enableAll();
	hemi.layers.enableAll();
	scene.add(sunLight, sunLight.target, hemi);

	// time of day
	const TIMES = [['mattina', 0.36], ['mezzogiorno', 0.5], ['pomeriggio', 0.6], ['tramonto', 0.725], ['notte', 0.92]];
	let ti = 0;
	let hemiDay = 0.75, envAir = 1;
	const sunBase = new THREE.Color(1, 1, 1);
	const setTime = (tod) => {
		const a = (tod - 0.25) * Math.PI * 2;
		let s = new THREE.Vector3(Math.cos(a) * 0.82, Math.sin(a) * 0.93, 0.38).normalize();
		if (rig.hole) {
			// the black hole stays low on the horizon; its disk of matter gives an orange light
			const el = 0.075 + 0.06 * Math.sin(Math.PI * 2 * tod), az = Math.PI * tod + 0.6;
			s = new THREE.Vector3(Math.cos(az) * Math.cos(el), Math.sin(el), Math.sin(az) * Math.cos(el));
			ATMO_UNIFORMS.uHole.value.set(s.x, s.y, s.z, 0.1);
		}
		ATMO_UNIFORMS.uSun.value.copy(s);
		const low = 1 - THREE.MathUtils.smoothstep(s.y, 0.0, 0.35);
		// with air the low sun turns orange; without air it stays white
		const warm = atm < 0.1 ? 0 : low * 0.85 * Math.min(atm, 1);
		const sc = new THREE.Color(1, 0.97, 0.9).lerp(new THREE.Color(P.sunset[0] * 0.9 + 0.1, P.sunset[1] * 0.9 + 0.1, P.sunset[2] * 0.9 + 0.1), warm);
		sc.multiplyScalar(THREE.MathUtils.smoothstep(s.y, -0.08, 0.1) * +P.sunI * (atm < 0.1 ? 1.15 : 1.0));
		if (rig.hole) sc.setRGB(1.0, 0.74, 0.5).multiplyScalar(0.85 * +P.sunI);
		ATMO_UNIFORMS.uSunCol.value.copy(sc);
		sunBase.copy(sc);
		sunLight.color.copy(sc);
		if (rig.two) {
			const el = Math.asin(s.y) + rig.dEl, az = Math.atan2(s.z, s.x) + rig.dAz;
			const s2 = new THREE.Vector3(Math.cos(az) * Math.cos(el), Math.sin(el), Math.sin(az) * Math.cos(el));
			ATMO_UNIFORMS.uSun2.value.copy(s2);
			ATMO_UNIFORMS.uSun2Col.value.copy(rig.c).multiplyScalar(rig.i * +P.sunI * THREE.MathUtils.smoothstep(s2.y, -0.08, 0.1));
			sun2Light.color.copy(ATMO_UNIFORMS.uSun2Col.value);
			sun2Light.position.copy(s2).multiplyScalar(100);
		}
		const day = THREE.MathUtils.smoothstep(s.y, -0.12, 0.18);
		hemiDay = 0.15 + 0.6 * day;
		hemi.intensity = hemiDay * ATMO_UNIFORMS.uAir.value;
		$('b-time').textContent = 'Ora: ' + TIMES[ti][0];
	};
	setTime(TIMES[ti][1]);
	// the sky reflected on the ship: a small picture of the sky all round, made again when the
	// time of day changes
	const pmrem = new THREE.PMREMGenerator(renderer);
	const envScene = new THREE.Scene();
	const envSky = makeSky();
	envSky.scale.setScalar(50);
	envScene.add(envSky);
	let envRT = null;
	const makeEnv = () => {
		envAir = ATMO_UNIFORMS.uAir.value;
		const keep = ATMO_UNIFORMS.uCam.value.clone();
		ATMO_UNIFORMS.uCam.value.set(0, 0, 0);
		const old = envRT;
		envRT = pmrem.fromScene(envScene, 0, 0.1, 200);
		ATMO_UNIFORMS.uCam.value.copy(keep);
		scene.environment = envRT.texture;
		if (old) old.dispose();
	};
	makeEnv();

	status('Preparo il terreno…');
	const terrain = new Terrain(scene, P, seed, { col: cols.tex, nor: nors.tex, tone, mean });
	const scatter = new Scatter(scene, P, seed, H);
	const wl = H.waterLevel();
	const water = new Water(scene, P, wl);
	water.mesh.visible = P.waterOn;
	const planetMsg = { type: 'planet', planet: P, seed, sun: ATMO_UNIFORMS.uSun.value.toArray() };
	const clouds = new Clouds(renderer, P);
	const ship = makeShip();
	ship.traverse((o) => {
		o.layers.set(2);   // drawn after the sea (see draw)
		if (o.isMesh && !(ship.userData.plumes || []).includes(o)) { o.castShadow = true; o.receiveShadow = true; }
	});
	sunLight.castShadow = true;
	sunLight.shadow.mapSize.set(1024, 1024);
	Object.assign(sunLight.shadow.camera, { left: -11, right: 11, top: 11, bottom: -11, near: 60, far: 140 });
	sunLight.shadow.camera.updateProjectionMatrix();
	sunLight.shadow.bias = -0.0004;
	sunLight.shadow.normalBias = 0.03;
	sunLight.shadow.radius = 3;
	const sunShadow = new SunShadow(2048, 520);
	sunShadow.init(renderer);
	let shipShade = 0;
	let thrSm = 0.3;
	scene.add(ship);
	const flight = new Flight(H);
	const chase = new ChaseCam(camera);
	const origin = new THREE.Vector2(0, 0);
	ATMO_UNIFORMS.uOrigin.value = origin;

	// the picture
	let capQ = 1.0, okSec = 0;
	let scale = 0.75;           // share of the screen's pixels (each side) drawn by the 3D scene
	let sceneRT = null;
	const makeRT = (w, h) => {
		if (sceneRT && sceneRT.width === w && sceneRT.height === h) return;
		if (sceneRT) sceneRT.dispose();
		sceneRT = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, depthBuffer: true });
		sceneRT.depthTexture = new THREE.DepthTexture(w, h, THREE.UnsignedIntType);
		sceneRT.texture.minFilter = sceneRT.texture.magFilter = THREE.LinearFilter;
	};
	const composeMat = new THREE.ShaderMaterial({
		uniforms: {
			tScene: { value: null }, tDepth: { value: null }, tCloud: { value: null }, tCloudD: { value: null },
			uCloudRes: { value: new THREE.Vector2(1, 1) }, uCloudOn: { value: 0 }, uInvProj: { value: new THREE.Matrix4() },
			uTexel: { value: new THREE.Vector2() }, uSharp: { value: 0 }, uExposure: { value: 1.0 },
		},
		vertexShader: 'varying vec2 vUv; void main(){ vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }',
		fragmentShader: COMPOSE_FRAG,
		depthTest: false,
		depthWrite: false,
	});
	// the distance of the ground behind every pixel, for the sea (it cannot read the depth it
	// draws into, so a copy is made after the ground and before the water)
	let floorRT = null;
	const floorMat = new THREE.ShaderMaterial({
		uniforms: { tScene: { value: null } },
		vertexShader: 'varying vec2 vUv; void main(){ vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }',
		fragmentShader: `precision highp float; uniform sampler2D tScene; varying vec2 vUv;
			void main() { gl_FragColor = vec4(texture2D(tScene, vUv).a, 0.0, 0.0, 1.0); }`,
		depthTest: false,
		depthWrite: false,
	});
	const floorScene = new THREE.Scene();
	floorScene.add(fullscreen(floorMat));
	const composeScene = new THREE.Scene();
	composeScene.add(fullscreen(composeMat));
	const ocam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

	let W = 0, Hh = 0;
	const resize = () => {
		const dpr = window.devicePixelRatio || 1;
		W = Math.round(canvas.clientWidth * dpr);
		Hh = Math.round(canvas.clientHeight * dpr);
		renderer.setSize(W, Hh, false);
		camera.aspect = W / Hh;
		camera.updateProjectionMatrix();
	};
	window.addEventListener('resize', resize);
	resize();

	// ------------------------------------------------------------------ controls
	const joyEl = $('joy'), knob = $('knob');
	let joyId = null;
	const joyMove = (e) => {
		const r = joyEl.getBoundingClientRect();
		let x = (e.clientX - (r.left + r.width / 2)) / (r.width / 2);
		let y = (e.clientY - (r.top + r.height / 2)) / (r.height / 2);
		const l = Math.hypot(x, y);
		if (l > 1) { x /= l; y /= l; }
		flight.joy.set(x, -y);
		knob.style.transform = `translate(${x * r.width * 0.32}px, ${y * r.height * 0.32}px)`;
		if (flight.mode === 'auto') setMode('manuale');
	};
	joyEl.addEventListener('pointerdown', (e) => { joyId = e.pointerId; joyEl.setPointerCapture(joyId); joyMove(e); });
	joyEl.addEventListener('pointermove', (e) => { if (e.pointerId === joyId) joyMove(e); });
	const joyUp = (e) => { if (e.pointerId === joyId) { joyId = null; flight.joy.set(0, 0); knob.style.transform = ''; } };
	joyEl.addEventListener('pointerup', joyUp);
	joyEl.addEventListener('pointercancel', joyUp);
	const thr = $('thr');
	thr.addEventListener('input', () => { flight.throttle = thr.value / 100; });
	thr.value = flight.throttle * 100;
	// choosing the planet (for now the page starts again on the new one; the trip through space comes later)
	const plEl = $('planets'), plList = $('pl-list');
	for (const q of planets) {
		const b = document.createElement('button');
		b.innerHTML = `${q.name || q.label}${q.name ? `<small>${q.label}</small>` : ''}`;
		if (q.id === P.id) b.className = 'cur';
		b.onclick = () => {
			plEl.hidden = true;
			if (q.id === P.id && trip.phase !== 'orbit') return;
			trip.go(q.id, flight);
		};
		plList.appendChild(b);
	}
	$('b-planet').onclick = () => { plEl.hidden = !plEl.hidden; };
	$('pl-close').onclick = () => { plEl.hidden = true; };
	const setMode = (m) => { flight.mode = m; $('b-mode').textContent = 'Volo: ' + (m === 'auto' ? 'automatico' : 'manuale'); };
	$('b-mode').onclick = () => setMode(flight.mode === 'auto' ? 'manuale' : 'auto');
	const VIEWS = ['inseguimento', 'abitacolo', 'laterale'];
	$('b-view').onclick = () => {
		chase.view = VIEWS[(VIEWS.indexOf(chase.view) + 1) % VIEWS.length];
		chase.first = true;
		$('b-view').textContent = 'Vista: ' + chase.view;
	};
	$('b-time').onclick = () => {
		ti = (ti + 1) % TIMES.length;
		setTime(TIMES[ti][1]);
		makeEnv();
		terrain.resetLight();
	};
	const QUAL = { automatica: null, alta: 0.8, massima: 1.0 };
	let qual = 'automatica';
	$('b-q').onclick = () => {
		const k = Object.keys(QUAL);
		qual = k[(k.indexOf(qual) + 1) % k.length];
		$('b-q').textContent = 'Qualità: ' + qual;
		if (QUAL[qual]) scale = QUAL[qual];
	};
	$('b-perf').onclick = () => { $('perf').hidden = !$('perf').hidden; };
	// full screen (and, where the browser allows, the screen held landscape)
	// inside the Spacetrip page (index.html) the full screen belongs to that page, so it stays on
	// when the game starts again on another planet
	let topDoc = document;
	try { if (window.parent !== window && window.parent.document) topDoc = window.parent.document; } catch (e) { topDoc = document; }
	const fsEl = topDoc.documentElement;
	const isFs = () => !!(topDoc.fullscreenElement || topDoc.webkitFullscreenElement);
	const fsLabel = () => { $('b-full').textContent = isFs() ? 'Esci dallo schermo intero' : 'Schermo intero'; };
	if (!(fsEl.requestFullscreen || fsEl.webkitRequestFullscreen)) $('b-full').hidden = true;
	$('b-full').onclick = async () => {
		try {
			if (isFs()) await (topDoc.exitFullscreen || topDoc.webkitExitFullscreen).call(topDoc);
			else {
				await (fsEl.requestFullscreen || fsEl.webkitRequestFullscreen).call(fsEl, { navigationUI: 'hide' });
				if (screen.orientation && screen.orientation.lock) screen.orientation.lock('landscape').catch(() => {});
			}
		} catch (e) { /* refused by the browser */ }
		fsLabel();
	};
	topDoc.addEventListener('fullscreenchange', () => { fsLabel(); setTimeout(resize, 60); });
	topDoc.addEventListener('webkitfullscreenchange', () => { fsLabel(); setTimeout(resize, 60); });
	fsLabel();
	// keyboard on a computer: arrows or WASD steer, +/- the speed
	const keys = new Set();
	window.addEventListener('keydown', (e) => { keys.add(e.key.toLowerCase()); });
	window.addEventListener('keyup', (e) => { keys.delete(e.key.toLowerCase()); });

	// ------------------------------------------------------------------ frame
	let last = performance.now();
	let acc = 0, nfr = 0, worst = 0, tAcc = 0;
	let gpuMs = 0, query = null, gpuAcc = 0, gpuN = 0;
	let started = false;
	const t0 = performance.now();
	const frustum = new THREE.Frustum();
	const pv = new THREE.Matrix4();
	const tmp = new THREE.Vector3();
	// the weather and the things met along the way
	const world = new World(scene, P, H, clouds, wl);
	const skyBase = { sun: sunBase, skyZ: ATMO_UNIFORMS.uSkyZ.value.clone(), skyH: ATMO_UNIFORMS.uSkyH.value.clone(), fog: ATMO_UNIFORMS.uFogD.value };
	world.base = skyBase;
	// the voyage between planets
	const trip = new Trip(renderer, P, planets);
	trip.ship = ship;
	trip.camera.layers.enableAll();
	trip.plasma.layers.set(4);
	ship.add(trip.plasma);
	trip.onSpace = (on) => {
		if (on) { scene.remove(ship); trip.scene.add(ship); ship.position.set(0, 0, 0); ship.quaternion.identity(); }
		else { trip.scene.remove(ship); scene.add(ship); }
	};
	const arriving = new URLSearchParams(location.search).get('arrivo') === '1';
	if (arriving) {
		flight.pos.y = 40000;
		trip.arrive(flight);
	}
	$('o-dest').onclick = () => { plEl.hidden = false; };
	$('b-sound').onclick = () => { sound.setOn(!sound.on); $('b-sound').textContent = 'Suono: ' + (sound.on ? 'sì' : 'no'); };
	$('b-info').onclick = () => {
		$('in-name').textContent = (P.name || P.label) + (P.name ? ' · ' + P.label : '');
		const facts = (P.facts || []).map((f) => `<li>${f}</li>`).join('');
		const lab = (P.lab || []).filter((x) => x).join(' · ');
		$('in-body').innerHTML = (facts ? `<ul>${facts}</ul>` : '') + (lab ? `<div>Paesaggi: ${lab}</div>` : '')
			+ `<div>Meteo possibile: ${world.kinds.join(', ')}</div>`
			+ `<div>Comandi: cerchio a sinistra per pilotare (frecce o WASD), barra a destra per la velocità (+ e −). Scegli un altro pianeta con «Pianeta»: la nave sale nello spazio e ci va passando dall'iperspazio. Salendo oltre 40 km arrivi in orbita.</div>`;
		$('info').hidden = false;
	};
	$('in-close').onclick = () => { $('info').hidden = true; };
	$('o-back').onclick = () => trip.back(flight);
	const METEO = ['automatico', ...world.kinds];
	$('b-meteo').hidden = world.kinds.length < 2;
	$('b-meteo').onclick = () => {
		const m = METEO[(METEO.indexOf(world.mode) + 1) % METEO.length];
		world.setMode(m);
		$('b-meteo').textContent = 'Meteo: ' + m;
	};
	window.__st = { flight, terrain, camera, clouds, ship, sunShadow, renderer, scene, THREE, world, trip };

	const frame = (now) => {
		requestAnimationFrame(frame);
		let dt = (now - last) / 1000;
		// 120 Hz screens: one frame in two is enough (and keeps the phone cool)
		if (dt < 1 / 75) return;
		last = now;
		dt = Math.min(dt, 0.1);
		// keyboard
		if (keys.size) {
			const kx = (keys.has('arrowright') || keys.has('d') ? 1 : 0) - (keys.has('arrowleft') || keys.has('a') ? 1 : 0);
			const ky = (keys.has('arrowup') || keys.has('w') ? 1 : 0) - (keys.has('arrowdown') || keys.has('s') ? 1 : 0);
			if (kx || ky) { if (flight.mode === 'auto') setMode('manuale'); flight.joy.set(kx, ky); } else if (joyId === null) flight.joy.set(0, 0);
			if (keys.has('+')) { flight.throttle = Math.min(1, flight.throttle + dt * 0.4); thr.value = flight.throttle * 100; }
			if (keys.has('-')) { flight.throttle = Math.max(0, flight.throttle - dt * 0.4); thr.value = flight.throttle * 100; }
		}
		// GPU time (when the browser offers it)
		if (timerExt) {
			if (query) {
				const av = gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE);
				if (av && !gl.getParameter(timerExt.GPU_DISJOINT_EXT)) {
					gpuAcc += gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6;
					gpuN++;
					gl.deleteQuery(query);
					query = null;
				}
			}
		}
		const qNow = timerExt && !query ? gl.createQuery() : null;
		if (qNow) gl.beginQuery(timerExt.TIME_ELAPSED_EXT, qNow);

		ATMO_UNIFORMS.uTime.value += dt;
		ATMO_UNIFORMS.uWind.value.set(ATMO_UNIFORMS.uTime.value * 6, ATMO_UNIFORMS.uTime.value * 2);
		if (started) flight.step(dt);
		chase.step(dt, flight, H, origin);
		world.label = '';
		world.update(dt, flight, camera, origin, H);
		sunLight.color.copy(ATMO_UNIFORMS.uSunCol.value);
		// floating origin: every 3 km the scene's zero moves to the camera
		if (Math.abs(camera.position.x) > 3000 || Math.abs(camera.position.z) > 3000) {
			const dx = Math.round(camera.position.x), dz = Math.round(camera.position.z);
			origin.x += dx;
			origin.y += dz;
			camera.position.x -= dx;
			camera.position.z -= dz;
			terrain.setOrigin(origin);
			scatter.shifted();
			clouds.shifted(dx, dz);
			chase.step(0, flight, H, origin);
		}
		// the near plane moves out when flying high (more depth precision far away)
		const nearW = Math.min(Math.max((camera.position.y - wl) * 0.0012, 1.0), 12.0);
		if (Math.abs(nearW - camera.near) > camera.near * 0.15) {
			camera.near = nearW;
			camera.updateProjectionMatrix();
		}
		camera.updateMatrixWorld();
		ATMO_UNIFORMS.uCam.value.copy(camera.position);
		sky.position.copy(camera.position);
		// ship
		ship.position.set(flight.pos.x - origin.x, flight.pos.y, flight.pos.z - origin.y);
		ship.quaternion.copy(flight.quat);
		ship.visible = chase.view !== 'abitacolo';
		// the exhaust follows the throttle (quickly) and the speed (the jet is longer when fast)
		thrSm += ((flight.ctl ? 1 : flight.throttle) - thrSm) * Math.min(dt * 4, 1);
		EXHAUST.uThr.value = thrSm;
		EXHAUST.uT.value += dt;
		const thrust = 0.55 + 0.5 * thrSm + flight.speed / 1500;
		for (const p of ship.userData.plumes) p.scale.set(0.85 + 0.3 * thrSm, 0.85 + 0.3 * thrSm, thrust);
		sunLight.position.copy(ship.position).addScaledVector(ATMO_UNIFORMS.uSun.value, 100);
		// is the ship in the shadow of a mountain? (a few looks along the way to the sun)
		{
			const sd = ATMO_UNIFORMS.uSun.value;
			let hit = 0;
			if (sd.y > -0.05) {
				for (let i = 1; i <= 18 && !hit; i++) {
					const k = 12 * i * i;
					const px = flight.pos.x + sd.x * k, py = flight.pos.y + sd.y * k, pz = flight.pos.z + sd.z * k;
					if (H.h(px, pz, 6) > py) hit = 1;
				}
			}
			shipShade += (hit - shipShade) * Math.min(dt * 6, 1);
			sunLight.intensity = 2.2 * (1 - 0.88 * shipShade);
		}
		sunLight.target.position.copy(ship.position);
		// ground, sea, clouds' cover
		pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
		frustum.setFromProjectionMatrix(pv);
		terrain.update(camera.position, frustum);
		scatter.update(camera.position, origin, now);
		water.update(camera.position, origin, planetMsg);
		// how high above the planet: the air left above, and how low the horizon is
		const altS = Math.max(camera.position.y - (P.waterOn ? wl : 0), 0);
		ATMO_UNIFORMS.uAir.value = Math.min(atm, 1) * Math.exp(-altS / 7000);
		ATMO_UNIFORMS.uDip.value = Math.acos(800000 / (800000 + altS));
		// high up the ship is lit by the sun alone: less light from the sky, a darker reflection
		hemi.intensity = hemiDay * (0.15 + 0.85 * ATMO_UNIFORMS.uAir.value);
		if (Math.abs(ATMO_UNIFORMS.uAir.value - envAir) > 0.12 * Math.max(envAir, 0.05) + 0.01) makeEnv();
		clouds.updateCover(origin.x + camera.position.x, origin.y + camera.position.z, altS);
		trip.ready = terrain.ready;
		// above 40 km the voyage begins by itself: the planet seen from orbit
		if (!trip.phase && flight.pos.y > 39500) trip.go(null, flight);
		const space = trip.step(dt, flight);
		trip.plasma.visible = trip.plasmaMat.uniforms.uI.value > 0.01;
		// the sounds
		while (world.thunder.length && world.thunder[0].at <= world.t) sound.thunder(world.thunder.shift().dist);
		sound.update({
			speed: flight.speed, throttle: flight.throttle,
			air: space ? 0 : ATMO_UNIFORMS.uAir.value,
			rain: space ? 0 : world.precip.mat.uniforms.uAmt.value * (world.state === 'neve' ? 0.2 : 1),
			hyper: trip.hyper.material.uniforms.uK.value,
			plasma: trip.plasmaMat.uniforms.uI.value,
		});
		$('orbit').hidden = !(trip.phase === 'orbit' && !trip.target);
		if (!started && (terrain.ready || now - t0 > 12000 || (arriving && now - t0 > 1500))) {
			started = true;
			$('load').hidden = true;
		}
		// draw: the scene, the clouds over it, then the final picture on the screen
		const sw = Math.max(64, Math.round(W * scale)), sh = Math.max(64, Math.round(Hh * scale));
		makeRT(sw, sh);
		if (!floorRT || floorRT.width !== sw || floorRT.height !== sh) {
			if (floorRT) floorRT.dispose();
			floorRT = new THREE.WebGLRenderTarget(sw, sh, { type: THREE.HalfFloatType, format: THREE.RedFormat, depthBuffer: false });
			floorRT.texture.minFilter = floorRT.texture.magFilter = THREE.NearestFilter;
		}
		renderer.info.reset();
		let crt = null;
		if (space) {
			// in space: the planet from orbit, the stars, the ship
			trip.camera.aspect = W / Hh;
			trip.camera.updateProjectionMatrix();
			renderer.setRenderTarget(sceneRT);
			renderer.render(trip.scene, trip.camera);
			const u0 = composeMat.uniforms;
			u0.tScene.value = sceneRT.texture;
			u0.tDepth.value = sceneRT.depthTexture;
			u0.uTexel.value.set(1 / sw, 1 / sh);
			u0.uSharp.value = scale < 0.98 ? 0.35 : 0.0;
			u0.uCloudOn.value = 0;
			renderer.setRenderTarget(null);
			renderer.render(composeScene, ocam);
		} else {
		// 0: the shadows near the camera (the ground and the ship, seen from the sun)
		if (ATMO_UNIFORMS.uSun.value.y > 0.02 && !location.search.includes('ombre=0')) {
			const fw = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
			fw.y = 0;
			if (fw.lengthSq() > 1e-4) fw.normalize();
			const ctr = camera.position.clone().addScaledVector(fw, 300);
			ctr.y = Math.max(H.h(ctr.x + origin.x, ctr.z + origin.y, 4), wl);
			sunShadow.place(ctr, ATMO_UNIFORMS.uSun.value);
			sunShadow.render(renderer, scene, terrain, ship, [sky]);
		} else {
			sunShadow.off();
		}
		// 1: sky, ground, trees and rocks
		camera.layers.set(0);
		camera.layers.enable(3);
		renderer.setRenderTarget(sceneRT);
		renderer.render(scene, camera);
		// 2: where the ground is, for the sea
		floorMat.uniforms.tScene.value = sceneRT.texture;
		renderer.setRenderTarget(floorRT);
		renderer.render(floorScene, ocam);
		// 3: the sea, over the ground already drawn
		water.mat.uniforms.uFloorD.value = floorRT.texture;
		water.mat.uniforms.uRes.value.set(sw, sh);
		camera.layers.set(1);
		renderer.setRenderTarget(sceneRT);
		renderer.autoClear = false;
		renderer.render(scene, camera);
		// 4: the ship, over the sea (with its own shadows), then rain, lightning, plumes…
		camera.layers.set(2);
		camera.layers.enable(4);
		renderer.shadowMap.needsUpdate = true;
		renderer.render(scene, camera);
		renderer.autoClear = true;
		camera.layers.set(0);
		crt = clouds.render(camera, sceneRT.depthTexture, sw, sh);
		const u = composeMat.uniforms;
		u.tScene.value = sceneRT.texture;
		u.tDepth.value = sceneRT.depthTexture;
		u.uInvProj.value.copy(camera.projectionMatrixInverse);
		u.uTexel.value.set(1 / sw, 1 / sh);
		u.uSharp.value = scale < 0.98 ? 0.35 : 0.0;
		u.uCloudOn.value = crt ? 1 : 0;
		if (crt) {
			u.tCloud.value = crt.textures[0];
			u.tCloudD.value = crt.textures[1];
			u.uCloudRes.value.set(crt.width, crt.height);
		}
		renderer.setRenderTarget(null);
		renderer.render(composeScene, ocam);
		}
		if (qNow) { gl.endQuery(timerExt.TIME_ELAPSED_EXT); query = qNow; }

		// timing, automatic quality (aim: 60 a second)
		acc += dt; nfr++; worst = Math.max(worst, dt); tAcc += dt;
		if (tAcc >= 1) {
			const avg = acc / nfr * 1000;
			gpuMs = gpuN ? gpuAcc / gpuN : 0;
			const load = gpuMs > 0 ? gpuMs : avg;
			if (qual === 'automatica' && started) {
				if (gpuMs > 0) {
					if (load > 15.5) scale = Math.max(0.5, scale * (load > 20 ? 0.9 : 0.95));
					else if (load < 11.5) scale = Math.min(1.0, scale * 1.04);
				} else if (avg > 17.6) {
					// frames are being missed: draw fewer pixels, and remember where it went wrong
					capQ = Math.min(capQ, scale * 0.98);
					scale = Math.max(0.5, scale * (avg > 22 ? 0.88 : 0.94));
					okSec = 0;
				} else {
					// all frames on time: after a while, try a little more (up to where it went wrong)
					capQ = Math.min(1.0, capQ + 0.004);
					if (++okSec >= 2 && scale < capQ) { scale = Math.min(capQ, scale * 1.05); okSec = 0; }
				}
			}
			const info = renderer.info.render;
			$('perf').textContent =
				`PRESTAZIONI · 60 fps = 16,7 ms\n` +
				`Fotogramma: ${avg.toFixed(1)} ms medio · ${(worst * 1000).toFixed(1)} ms il peggiore · ${Math.round(nfr / tAcc)} fps\n` +
				`Scheda grafica: ${gpuMs > 0 ? gpuMs.toFixed(1) + ' ms' : 'tempo non disponibile in questo browser'}\n` +
				`Scena ${sw}×${sh} (${Math.round(scale * 100)}%) · nuvole ${crt ? crt.width + '×' + crt.height : 'no'}\n` +
				`Riquadri di terreno: ${terrain.drawn} disegnati, ${terrain.tiles.size} pronti, ${terrain.queue.length} in coda\n` +
				`Disegni ${info.calls} · triangoli ${Math.round(info.triangles / 1000)}k\n` +
				`Schermo ${W}×${Hh} · ${navigator.hardwareConcurrency || '?'} processori`;
			acc = 0; nfr = 0; worst = 0; tAcc = 0; gpuAcc = 0; gpuN = 0;
		}
		const kmh = Math.round(flight.speed * 3.6);
		$('meta').textContent = `${P.name ? P.name + ' · ' + P.label : P.label}${world.kinds.length > 1 ? ' · ' + world.state : ''}\nQuota ${trip.inSpace ? Math.round(trip.alt / 1000) + ' km' : Math.round(flight.alt) + ' m'} · ${kmh} km/h · risoluzione ${Math.round(scale * 100)}%`;
		$('event').textContent = trip.phase ? '◆ ' + trip.label() : (world.label ? '◆ ' + world.label : '');
	};
	requestAnimationFrame(frame);
}

start().catch((e) => {
	console.error(e);
	status('Errore: ' + (e && e.message ? e.message : e));
});
