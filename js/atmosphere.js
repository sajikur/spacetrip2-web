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
	uEdge: { value: 0.6 },          // where the edge of the drawn ground starts melting (share of uView)
	uSunS: { value: 1.0 },          // size of the sun disk (0 = hidden behind the clouds)
	uSoft: { value: 0.0 },          // overcast light: little direct sun, much light from the sky
	uSun2: { value: new THREE.Vector3(0, -1, 0) },  // a second sun (colour black = none)
	uSun2Col: { value: new THREE.Color(0, 0, 0) },
	uSun2S: { value: 1.0 },
	uBodyDir: { value: new THREE.Vector3(0, 1, 0) }, // a big body in the sky: Earth, Jupiter, Saturn…
	uBodyP: { value: new THREE.Vector4(0, 0, 0, 0) },  // angular size (tan), kind, ring tilt, visibility
	uRing: { value: 0.0 },          // the planet's own rings across the sky
	uRingC: { value: new THREE.Color(0.9, 0.8, 0.65) },
	uAurora: { value: 0.0 },
	uHole: { value: new THREE.Vector4(0, 1, 0, 0) },   // a black hole in the sky: direction, angular size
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
uniform float uEdge;
uniform vec4 uHole;
uniform float uSoft;
uniform vec3 uSun2;
uniform vec3 uSun2Col;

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
	c += uSunCol * (hgPhase(mu, 0.76) * 0.12 + hgPhase(mu, 0.3) * 0.05) * day * (0.6 + 0.8 * t) * (uHole.w > 0.0 ? 0.3 : 1.0);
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
	f = max(f, smoothstep(uView * uEdge, uView * 0.97, dist));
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
			uniform float uSunS;
			uniform float uSun2S;
			uniform vec3 uBodyDir;
			uniform vec4 uBodyP;
			uniform float uRing;
			uniform vec3 uRingC;
			uniform float uAurora;
			float h21(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
			float vn2(vec2 p) {
				vec2 i = floor(p), f = fract(p);
				vec2 u = f * f * (3.0 - 2.0 * f);
				return mix(mix(h21(i), h21(i + vec2(1, 0)), u.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), u.x), u.y);
			}
			float fbm2(vec2 p) { return vn2(p) * 0.5 + vn2(p * 2.1 + 3.1) * 0.27 + vn2(p * 4.3 + 7.7) * 0.15 + vn2(p * 8.9 + 1.3) * 0.08; }
			// how much air the view crosses from here to space (1 = all of it, 0 = none)
			float airK(float yS) { return min((1.0 - exp(-3.0 * uAir / max(yS + 0.035, 0.035))) / 0.95, 1.0); }
			// the surface of a big body seen in the sky: q on its disk (-1..1), n its normal
			vec3 bodySurface(float kind, vec2 q, vec3 n, float tilt) {
				float lat = q.y * cos(tilt) + q.x * sin(tilt) * 0.3;
				if (kind < 1.5) {
					// Earth: seas, land, white clouds, ice at the poles
					float land = smoothstep(0.52, 0.6, fbm2(n.xy * 2.6 + n.z * 1.7 + 4.0));
					vec3 c = mix(vec3(0.02, 0.07, 0.22), mix(vec3(0.14, 0.24, 0.08), vec3(0.42, 0.34, 0.22), fbm2(n.xy * 9.0)), land);
					c = mix(c, vec3(0.9), smoothstep(0.78, 0.92, abs(lat)));
					float cl = smoothstep(0.5, 0.75, fbm2(n.xy * 4.0 + vec2(n.z * 3.0, 9.0)));
					return mix(c, vec3(0.95), cl * 0.85);
				}
				if (kind < 2.5) {
					// Jupiter: bands and the great red spot
					float b = lat * 9.0 + fbm2(vec2(q.x * 3.0, lat * 12.0)) * 1.6;
					vec3 c = mix(vec3(0.78, 0.66, 0.5), vec3(0.55, 0.38, 0.26), 0.5 + 0.5 * sin(b * 3.1));
					c = mix(c, vec3(0.92, 0.88, 0.8), smoothstep(0.6, 0.95, sin(b * 1.7 + 1.0)) * 0.6);
					float spot = 1.0 - smoothstep(0.08, 0.13, length((q - vec2(0.35, -0.32)) * vec2(0.6, 1.0)));
					return mix(c, vec3(0.72, 0.32, 0.2), spot * 0.85);
				}
				if (kind < 3.5) {
					// Saturn: soft pale bands
					float b = lat * 7.0 + fbm2(vec2(q.x * 2.0, lat * 8.0)) * 0.6;
					return mix(vec3(0.86, 0.76, 0.55), vec3(0.72, 0.6, 0.42), 0.5 + 0.5 * sin(b * 3.0));
				}
				if (kind < 4.5) {
					// Charon: grey ice, a dark red polar cap
					vec3 c = vec3(0.55, 0.54, 0.53) * (0.8 + 0.4 * fbm2(n.xy * 6.0));
					return mix(c, vec3(0.32, 0.18, 0.12), smoothstep(0.55, 0.8, lat));
				}
				if (kind < 5.5) {
					// a small dark moon full of craters (Phobos)
					return vec3(0.28, 0.25, 0.23) * (0.7 + 0.6 * fbm2(n.xy * 11.0));
				}
				if (kind < 6.5) {
					// Neptune: deep blue, faint bands, a dark spot and white streaks
					float b = lat * 6.0 + fbm2(vec2(q.x * 2.0, lat * 6.0)) * 0.5;
					vec3 c = mix(vec3(0.16, 0.3, 0.78), vec3(0.24, 0.42, 0.9), 0.5 + 0.5 * sin(b * 2.5));
					c = mix(c, vec3(0.07, 0.12, 0.4), 1.0 - smoothstep(0.08, 0.12, length((q - vec2(-0.3, 0.25)) * vec2(0.7, 1.0))));
					return mix(c, vec3(0.9), smoothstep(0.75, 0.9, fbm2(vec2(q.x * 3.0, lat * 20.0))) * 0.6);
				}
				if (kind < 7.5) {
					// Pluto: beige and dark red ground, the bright "heart"
					vec3 c = mix(vec3(0.75, 0.62, 0.5), vec3(0.4, 0.2, 0.13), smoothstep(0.4, 0.7, fbm2(n.xy * 3.0)));
					float heart = 1.0 - smoothstep(0.25, 0.32, length((q - vec2(0.25, -0.15)) * vec2(1.0, 1.25)));
					return mix(c, vec3(0.92, 0.9, 0.86), heart);
				}
				// the Moon: grey highlands and darker seas
				vec3 c = vec3(0.62, 0.61, 0.59) * (0.85 + 0.25 * fbm2(n.xy * 8.0));
				return mix(c, vec3(0.32, 0.31, 0.3), smoothstep(0.5, 0.62, fbm2(n.xy * 2.2 + 3.0)) * 0.8);
			}
			void main() {
				vec3 d = normalize(vDir);
				vec3 c = skyColor(d);
				float yS = d.y + uDip;
				float ka = airK(yS);
				float mu = dot(d, uSun);
				// the sun: a disk with a soft rim (its size depends on the planet's distance from it)
				if (uSunS > 0.05) {
					float r = 0.0118 * uSunS;
					c += uSunCol * smoothstep(cos(r * 1.25), cos(r), mu) * 40.0 * smoothstep(-0.05, 0.02, uSun.y + uDip);
					// without air the sun has no glow around it, but a faint corona
					c += uSunCol * pow(max(mu, 0.0), 2000.0 / uSunS) * 0.6 * (1.0 - ka);
				}
				// a second sun, smaller and coloured
				if (uSun2Col.r + uSun2Col.g + uSun2Col.b > 0.001) {
					float m2 = dot(d, uSun2);
					float r2 = 0.0118 * uSun2S;
					c += uSun2Col * (smoothstep(cos(r2 * 1.25), cos(r2), m2) * 34.0 + hgPhase(m2, 0.8) * 0.05 * ka) * smoothstep(-0.05, 0.02, uSun2.y + uDip);
				}
				// stars at night, and by day when the air is thin
				float thin = 1.0 - ka;
				float night = max(1.0 - smoothstep(-0.2, 0.02, uSun.y), smoothstep(0.75, 0.97, thin));
				if (night > 0.0 && yS > 0.0) {
					vec2 g = floor(vec2(atan(d.z, d.x), asin(d.y)) * 380.0);
					float s = h21(g);
					c += vec3(step(0.9975, s) * (s - 0.9975) * 400.0) * night;
				}
				// the planet's own rings: an arc across the sky (rings in the equatorial plane of a
				// planet seen from 35 degrees of latitude)
				if (uRing > 0.0 && yS > 0.0) {
					vec3 A = vec3(0.0, 0.574, 0.819);
					float dA = dot(d, A);
					if (dA < -1e-3) {
						float t = -A.y / dA;
						float rr = length(d * t + vec3(0.0, 1.0, 0.0));
						if (rr > 1.35 && rr < 2.35) {
							float band = 0.55 + 0.25 * sin(rr * 47.0) + 0.2 * sin(rr * 131.0 + 1.3);
							band *= smoothstep(1.35, 1.42, rr) * (1.0 - smoothstep(2.25, 2.35, rr)) * (1.0 - 0.85 * smoothstep(1.83, 1.85, rr) * (1.0 - smoothstep(1.89, 1.91, rr)));
							vec3 rc = uRingC * (uSunCol * 0.9 + 0.04) * band * uRing;
							c = mix(c, c + rc * 0.9, smoothstep(0.0, 0.03, yS));
						}
					}
				}
				// the aurora, at night: green curtains with purple tops
				if (uAurora > 0.0 && yS > 0.02) {
					float nt = 1.0 - smoothstep(-0.25, -0.02, uSun.y);
					if (nt > 0.0) {
						float az = atan(d.z, d.x);
						float el = asin(clamp(d.y, -1.0, 1.0));
						float cur = fbm2(vec2(az * 3.0 + uTime * 0.02, uTime * 0.03));
						float rays = 0.6 + 0.4 * vn2(vec2(az * 90.0, uTime * 0.4));
						float lo = 0.12 + 0.18 * cur;
						float a = smoothstep(lo, lo + 0.05, el) * (1.0 - smoothstep(lo + 0.08, lo + 0.45, el)) * smoothstep(0.42, 0.7, cur) * rays;
						vec3 ac = mix(vec3(0.15, 1.0, 0.45), vec3(0.6, 0.25, 0.9), smoothstep(lo + 0.1, lo + 0.4, el));
						c += ac * a * 0.35 * nt * uAurora;
					}
				}
				// a black hole low on the horizon: a dark disk, the bright ring of light bent round it,
				// the glowing disk of matter falling in (brighter on the side coming towards us)
				if (uHole.w > 0.0) {
					vec3 hz = uHole.xyz;
					vec3 hx = normalize(cross(hz, vec3(0.0, 1.0, 0.0)));
					vec3 hy = cross(hx, hz);
					float ca = dot(d, hz);
					if (ca > 0.0) {
						vec2 q = vec2(dot(d, hx), dot(d, hy)) / ca / tan(uHole.w);
						float lq = length(q);
						vec2 dq = vec2(q.x, (q.y + 0.08) / 0.2);
						float rr = length(dq);
						float disk = smoothstep(1.35, 1.7, rr) * (1.0 - smoothstep(3.0, 5.4, rr));
						float sw = 0.55 + 0.45 * sin(atan(dq.y, dq.x) * 5.0 + rr * 3.0 - uTime * 0.5);
						float dop = 1.0 + 0.7 * clamp(q.x / max(rr, 1e-3), -1.0, 1.0);
						vec3 dc = mix(vec3(1.0, 0.42, 0.1), vec3(1.0, 0.92, 0.78), smoothstep(3.2, 1.5, rr)) * disk * sw * dop * 4.0;
						float hole = 1.0 - smoothstep(0.97, 1.03, lq);
						// the far side of the disk, bent over the top and under the bottom
						float halo = smoothstep(1.02, 1.12, lq) * (1.0 - smoothstep(1.12, 1.85, lq));
						vec3 hc = vec3(1.0, 0.66, 0.35) * halo * 1.4 * (0.7 + 0.3 * sin(atan(q.y, q.x) * 3.0 + uTime * 0.3)) * (0.4 + 0.6 * abs(q.y) / max(lq, 1e-3));
						vec3 ring = vec3(1.0, 0.86, 0.62) * exp(-pow((lq - 1.04) * 20.0, 2.0)) * 2.2;
						float front = q.y < -0.08 ? 1.0 : 0.0;
						c = c * (1.0 - hole) + (hc + ring) * (1.0 - hole) + dc * mix(1.0 - hole, 1.0, front);
					}
				}
				// a big body: Earth from the Moon, Jupiter from its moons, Saturn from Enceladus…
				if (uBodyP.x > 0.0) {
					vec3 bd = uBodyDir;
					vec3 rt = normalize(cross(bd, vec3(0.0, 1.0, 0.0)));
					vec3 up = cross(rt, bd);
					float cz = dot(d, bd);
					if (cz > 0.0) {
						vec2 q = vec2(dot(d, rt), dot(d, up)) / cz / uBodyP.x;
						float q2 = dot(q, q);
						float kind = uBodyP.y, tilt = uBodyP.z, vis = uBodyP.w;
						vec3 bc = vec3(0.0);
						float cover = 0.0;
						if (q2 < 1.0) {
							vec3 nn = normalize(q.x * rt + q.y * up - sqrt(1.0 - q2) * bd);
							float lam = max(dot(nn, uSun), 0.0);
							vec3 surf = bodySurface(kind, q, vec3(q, sqrt(1.0 - q2)), tilt);
							bc = surf * (uSunCol * lam * 1.4 + 0.006);
							// a thin bright rim of air on the Earth
							if (kind < 1.5) bc += vec3(0.2, 0.4, 1.0) * pow(q2, 6.0) * lam * 0.6;
							cover = smoothstep(1.0, 0.985, q2);
						}
						// Saturn's rings, crossing in front of the lower half
						if (kind > 2.5 && kind < 3.5) {
							float st = max(sin(tilt), 0.08);
							vec2 rq = vec2(q.x, q.y / st);
							float rr = length(rq);
							bool front = q2 >= 1.0 || q.y < 0.0;
							if (rr > 1.25 && rr < 2.25 && front) {
								float band = 0.6 + 0.25 * sin(rr * 30.0) + 0.15 * sin(rr * 77.0);
								band *= 1.0 - 0.9 * smoothstep(1.93, 1.95, rr) * (1.0 - smoothstep(2.0, 2.02, rr));
								vec3 rcol = vec3(0.85, 0.78, 0.62) * band * (uSunCol * 0.9 + 0.01);
								bc = mix(bc, rcol, 0.85);
								cover = max(cover, 0.85 * band);
							}
						}
						// the body hides what is behind it; the air in front of it still glows
						c = mix(c, bc * vis + c * ka * 0.6, cover * smoothstep(-0.01, 0.01, yS));
					}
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
