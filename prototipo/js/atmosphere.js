// The sky and the air: one GLSL function for the colour of the sky in any direction, shared by
// the sky dome, the haze over the ground and the reflections in the water, so they always agree.
import * as THREE from './three/three.module.js';

export const ATMO_UNIFORMS = {
	uSun: { value: new THREE.Vector3(0.4, 0.6, 0.3).normalize() },
	uSunCol: { value: new THREE.Color(1, 0.97, 0.9) },
	uSkyZ: { value: new THREE.Color('#2f74d0') },
	uSkyH: { value: new THREE.Color('#a9cdef') },
	uSunset: { value: new THREE.Color(1.0, 0.4, 0.15) },
	uFogD: { value: 0.00006 },      // haze per metre at sea level
	uFogH: { value: 1400.0 },       // haze thins with height (scale, m)
	uCam: { value: new THREE.Vector3() },
	uOrigin: { value: new THREE.Vector2() }, // absolute x, z of the scene's 0 (floating origin)
	uTime: { value: 0 },
	uCloudMap: { value: null },     // cloud cover (shadows on the ground)
	uCloudMapC: { value: new THREE.Vector3(0, 0, 40000) }, // centre x, z and span of that map
	uCloudCov: { value: 0.45 },
	uWind: { value: new THREE.Vector2() },
	uView: { value: 22000 },        // how far the ground is drawn: it fades into the sky before
	// the planet is round: far things sink below the horizon; high up the air thins out to space
	uInvR2: { value: 1 / (2 * 800000) }, // 1 / (2 × radius)
	uAir: { value: 1.0 },           // air left above the camera (1 at sea level, 0 in space)
	uDip: { value: 0.0 },           // how far below level the horizon is seen (radians)
};

export const ATMO_GLSL = /* glsl */ `
uniform vec3 uSun;
uniform vec3 uSunCol;
uniform vec3 uSkyZ;
uniform vec3 uSkyH;
uniform vec3 uSunset;
uniform float uFogD;
uniform float uFogH;
uniform vec3 uCam;
uniform vec2 uOrigin;
uniform float uTime;
uniform sampler2D uCloudMap;
uniform vec3 uCloudMapC;
uniform float uCloudCov;
uniform vec2 uWind;
uniform float uView;
uniform float uInvR2;
uniform float uAir;
uniform float uDip;

float hgPhase(float c, float g) {
	float g2 = g * g;
	return (1.0 - g2) / (12.566 * pow(max(1.0 + g2 - 2.0 * g * c, 1e-4), 1.5));
}

// how much of the day there is (0 night, 1 full day)
float dayK() {
	return smoothstep(-0.12, 0.18, uSun.y);
}

// sky colour seen along dir (linear light), without the sun disk
vec3 skyColor(vec3 dir) {
	// heights over the horizon are counted from the real horizon, lower when high up
	float yS = dir.y + uDip;
	float y = max(yS, 0.0);
	float day = dayK();
	float low = 1.0 - smoothstep(0.0, 0.35, uSun.y);       // the sun near the horizon
	float mu = dot(dir, uSun);
	// zenith to horizon: the horizon whiter, a thin bright band right at it
	vec3 zen = uSkyZ * (0.25 + 0.75 * day);
	vec3 hor = uSkyH * (0.3 + 0.7 * day);
	float t = pow(1.0 - y, 3.0);
	vec3 c = mix(zen, hor, t);
	// sunset: warm horizon on the side of the sun, purple-grey on the other side
	float side = 0.5 + 0.5 * mu;
	vec3 warm = uSunset * (0.7 + 0.6 * day);
	c = mix(c, warm, low * t * (0.35 + 0.65 * side * side) * smoothstep(-0.25, 0.05, uSun.y));
	// light scattered forward around the sun
	c += uSunCol * (hgPhase(mu, 0.76) * 0.12 + hgPhase(mu, 0.3) * 0.05) * day * (0.6 + 0.8 * t);
	// below the horizon: the haze colour
	if (yS < 0.0) {
		c = mix(c, hor * 0.85, smoothstep(0.0, -0.25, yS));
	}
	// thin air: little air along the view, little light scattered: the sky turns black, except a
	// thin bright band along the horizon, where the view still crosses a lot of air
	float m = uAir / max(yS + 0.035, 0.035);
	c *= min((1.0 - exp(-3.0 * m)) / 0.95, 1.0);
	// night
	c = mix(vec3(0.004, 0.006, 0.014), c, smoothstep(-0.2, 0.05, uSun.y));
	return c;
}

// haze between the eye and a point (relative to the camera): mix the colour towards the sky
vec3 applyFog(vec3 col, vec3 rel, float dist) {
	if (dist < 0.5) return col;
	vec3 dir = rel / dist;
	// the haze is thicker low down: integral of exp(-h / H) along the ray
	float h0 = uCam.y;
	float dh = rel.y;
	float k = 1.0 / uFogH;
	float a = exp(-max(h0, -200.0) * k);
	float od = abs(dh) > 1.0 ? a * (1.0 - exp(-dh * k)) / (dh * k) : a;
	float f = 1.0 - exp(-uFogD * dist * od);
	// the edge of what is drawn melts into the sky
	f = max(f, smoothstep(uView * 0.6, uView * 0.95, dist));
	vec3 fd = vec3(dir.x, max(dir.y, -0.02) * 0.6, dir.z);
	vec3 fc = skyColor(fd / max(length(fd), 1e-4));
	return mix(col, fc, clamp(f, 0.0, 1.0));
}

// shadow of the clouds on a point (absolute x, z), 0 = none
float cloudShadow(vec2 pa, float y) {
	if (uCloudCov < 0.01 || uSun.y < 0.05) return 0.0;
	vec2 q = pa + uSun.xz / uSun.y * max(1600.0 - y, 0.0) + uWind;
	vec2 uv = (q - uCloudMapC.xy) / uCloudMapC.z + 0.5;
	float c = texture(uCloudMap, uv).r * smoothstep(0.0, 0.04, min(min(uv.x, uv.y), min(1.0 - uv.x, 1.0 - uv.y)));
	return smoothstep(0.35, 0.65, c) * 0.75;
}
`;

// the sky dome: a big sphere around the camera, drawn first, the sun disk on it
export function makeSky() {
	const mat = new THREE.ShaderMaterial({
		uniforms: { ...ATMO_UNIFORMS },
		vertexShader: /* glsl */ `
			varying vec3 vDir;
			void main() {
				vDir = position;
				vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
				gl_Position = p.xyww;
			}`,
		fragmentShader: /* glsl */ `
			${ATMO_GLSL}
			varying vec3 vDir;
			float h21(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
			void main() {
				vec3 d = normalize(vDir);
				vec3 c = skyColor(d);
				float mu = dot(d, uSun);
				// the sun: a disk with a soft rim
				c += uSunCol * smoothstep(0.99985, 0.99993, mu) * 40.0 * smoothstep(-0.05, 0.02, uSun.y + uDip);
				// stars at night, and by day when the air is thin
				float yS = d.y + uDip;
				float thin = 1.0 - min((1.0 - exp(-3.0 * uAir / max(yS + 0.035, 0.035))) / 0.95, 1.0);
				float night = max(1.0 - smoothstep(-0.2, 0.02, uSun.y), smoothstep(0.55, 0.95, thin));
				if (night > 0.0 && yS > 0.0) {
					vec2 g = floor(vec2(atan(d.z, d.x), asin(d.y)) * 380.0);
					float s = h21(g);
					c += vec3(step(0.9975, s) * (s - 0.9975) * 400.0) * night;
				}
				gl_FragColor = vec4(c, -10000.0);   // alpha: no ground here (for the sea, main.js)
			}`,
		side: THREE.BackSide,
		depthWrite: false,
		depthTest: false,
	});
	const sky = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 24), mat);
	sky.scale.setScalar(50000);
	sky.renderOrder = -1000;
	sky.frustumCulled = false;
	return sky;
}
