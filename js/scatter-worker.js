// Where the trees, bushes, rocks and other things stand, square by square, off the main thread.
// Each 40 m cell holds at most one small group, chosen by a fixed draw: flying back over a place
// shows the same trees. Spacetrip · ideato da Mario Spiezio.
import { Heights, vn } from './noise.js';

let H = null;
let plan = [];
let seed = 0;
const CELL = 40;
const CHUNK = 240;

function ss(a, b, x) {
	const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
	return t * t * (3 - 2 * t);
}

function hash(ix, iz, k) {
	let h = Math.imul(ix, 73856093) ^ Math.imul(iz, 19349663) ^ Math.imul(k, 83492791) ^ seed;
	h = Math.imul(h ^ (h >>> 13), 1274126177);
	h = h ^ (h >>> 16);
	return (h & 0xffffff) / 16777216;
}

// forest here, clearing there: a smooth mask about 600 m across
function patch(x, z) {
	const gx = x / 600, gz = z / 600;
	const ix = Math.floor(gx), iz = Math.floor(gz);
	let fx = gx - ix, fz = gz - iz;
	fx = fx * fx * (3 - 2 * fx);
	fz = fz * fz * (3 - 2 * fz);
	const a = hash(ix, iz, 7), b = hash(ix + 1, iz, 7), c = hash(ix, iz + 1, 7), d = hash(ix + 1, iz + 1, 7);
	return (a + (b - a) * fx) * (1 - fz) + (c + (d - c) * fx) * fz;
}

const TREES = ['broad', 'pine', 'palm', 'mush'];

// farmland (the same masks as the ground's shader): 0 wild land, 1 fields, 2 woods among fields
function farm(ax, az, h, ny) {
	const f = +(P.farm || 0);
	if (f <= 0) return 0;
	const hn = h / (H.amp * 40);
	let zone = f * ss(0.78, 0.88, ny) * (1 - ss(0.36, 0.5, hn)) * ss(3, 12, h - H.waterLevel());
	zone = Math.min(zone * 1.6, 1) * ss(-0.38, -0.12, vn(ax * 0.00016 + 17, az * 0.00016 + 17) + 0.25 * (f - 0.7));
	if (zone < 0.5) return 0;
	const wn = vn(ax * 0.0009 + 31, az * 0.0009 + 31) * 0.62 + vn(ax * 0.0035 + 7, az * 0.0035 + 7) * 0.28 + vn(ax * 0.012 + 2, az * 0.012 + 2) * 0.1;
	return wn > 0.33 ? 2 : 1;
}
let P = {};

function chunk(cx, cz) {
	const wl = H.waterLevel();
	const amp = H.amp * 40;
	const out = plan.map(() => []);
	const n = CHUNK / CELL;
	for (let j = 0; j < n; j++) {
		for (let i = 0; i < n; i++) {
			const ix = Math.floor(cx * n) + i, iz = Math.floor(cz * n) + j;
			const ax = (ix + hash(ix, iz, 1)) * CELL, az = (iz + hash(ix, iz, 2)) * CELL;
			const pm = patch(ax, az);
			let fm = 0;
			if (+(P.farm || 0) > 0) {
				const h0 = H.h(ax, az, 6), gx = H.h(ax + 12, az, 6), gz = H.h(ax, az + 12, 6);
				fm = farm(ax, az, h0, 12 / Math.sqrt(144 + (gx - h0) * (gx - h0) + (gz - h0) * (gz - h0)));
			}
			for (let vi = 0; vi < plan.length; vi++) {
				const k = plan[vi];
				let dens = TREES.includes(k.kind) ? k.dens * (0.25 + 1.5 * pm * pm) : k.dens;
				if (TREES.includes(k.kind) && fm === 1) continue;
				if (TREES.includes(k.kind) && fm === 2) dens = 0.95;
				if (hash(ix, iz, 10 + vi) >= dens) continue;
				// the group: a few of the same kind around the cell's point
				const cnt = k.kind === 'cobble' ? 8 + Math.floor(hash(ix, iz, 5) * 6)
					: (k.kind === 'boulder' || k.kind === 'ice' || k.kind === 'crystal' || k.kind === 'iceblock') ? 2 + Math.floor(hash(ix, iz, 5) * 3)
					: TREES.includes(k.kind) ? 5 + Math.floor(hash(ix, iz, 5) * 6) : 3 + Math.floor(hash(ix, iz, 5) * 4);
				let placed = 0;
				for (let m = 0; m < cnt; m++) {
					const a = hash(ix, iz, 20 + m) * Math.PI * 2;
					const r = m === 0 ? 0 : (k.kind === 'cobble' ? 9 : TREES.includes(k.kind) ? 19 : 15) * Math.sqrt(hash(ix, iz, 40 + m));
					const x = ax + Math.cos(a) * r, z = az + Math.sin(a) * r;
					const h = H.h(x, z);
					if (h < wl + k.minh) continue;
					if (k.maxf < 1.9 && h > k.maxf * amp) continue;
					const hx = H.h(x + 4, z, 6), hz = H.h(x, z + 4, 6), h6 = H.h(x, z, 6);
					const ny = 4 / Math.sqrt(16 + (hx - h6) * (hx - h6) + (hz - h6) * (hz - h6));
					if (ny < k.ny) continue;
					const sc = (0.8 + 0.5 * hash(ix, iz, 60 + m)) * (k.kind === 'cobble' ? 0.6 + 0.8 * hash(ix, iz, 70 + m) : 1);
					out[vi].push(x, h, z, hash(ix, iz, 80 + m) * Math.PI * 2, sc, hash(ix, iz, 90 + m));
					placed++;
				}
				if (placed) break;
			}
		}
	}
	return out.map((a) => new Float64Array(a));
}

self.onmessage = (e) => {
	const m = e.data;
	if (m.type === 'planet') {
		H = new Heights(m.planet, m.seed);
		P = m.planet;
		plan = m.plan;
		seed = m.hseed | 0;
	} else if (m.type === 'chunk') {
		const lists = chunk(m.cx, m.cz);
		self.postMessage({ type: 'chunk', key: m.key, lists }, lists.map((l) => l.buffer));
	}
};
