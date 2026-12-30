// Builds one square of ground off the main thread: heights, slopes, which photograph goes where,
// and the light that does not change while flying (shadows of the mountains, open sky).
// The main thread only uploads what comes back.
import { Heights, vn } from './noise.js';

let H = null;
let P = null;
const N = 64;            // segments per side (65 x 65 vertices), plus a skirt all round
let sun = [0.5, 0.7, 0.3];

function ss(a, b, x) {
	const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
	return t * t * (3 - 2 * t);
}

// the light a point gets that does not move: 0..1 sun (not behind a mountain), 0..1 open sky
function light(x, z, h0, span, wl) {
	// shadow: a few steps towards the sun over a smoother ground
	const lxz = Math.hypot(sun[0], sun[2]);
	let sh = 1;
	if (sun[1] < 0.02) {
		sh = 0;
	} else if (lxz > 1e-3) {
		const dx = sun[0] / lxz, dz = sun[2] / lxz;
		const tanel = sun[1] / lxz;
		let d = Math.max(span * 0.6, 12);
		for (let i = 0; i < 7; i++) {
			const ray = h0 + d * tanel + 2 + d * 0.01;
			const th = Math.max(H.h(x + dx * d, z + dz * d, 6), wl);
			sh = Math.min(sh, Math.min(Math.max((ray - th) / (d * 0.08 + 3), 0), 1));
			d *= 1.9;
			if (sh <= 0) break;
		}
		sh = sh * sh * (3 - 2 * sh);
	}
	// open sky: how high the ground rises around, in six directions at two distances
	let occ = 0;
	for (let k = 0; k < 6; k++) {
		const a = k * 1.0472 + 0.3;
		const ca = Math.cos(a), sa = Math.sin(a);
		let best = 0;
		for (const r of [span * 1.5 + 20, span * 5 + 80]) {
			const th = Math.max(H.h(x + ca * r, z + sa * r, 5), wl);
			best = Math.max(best, (th - h0) / r);
		}
		occ += Math.min(Math.max(best, 0), 1.5) / 1.5;
	}
	const ao = 1 - 0.75 * (occ / 6);
	return [sh, ao];
}

function build(job) {
	const { id, x0, z0, size, parent } = job;
	const s = size / N;
	const oct = H.octFor(s);
	const wl = H.waterLevel();
	const M = N + 3; // one extra ring for the slopes
	const hg = new Float64Array(M * M);
	for (let j = 0; j < M; j++) {
		for (let i = 0; i < M; i++) {
			hg[j * M + i] = H.h(x0 + (i - 1) * s, z0 + (j - 1) * s, oct);
		}
	}
	const V = N + 1;
	const nv = V * V + 4 * N; // grid + skirt
	const pos = new Float32Array(nv * 3);
	const hm = new Float32Array(nv);
	const nor = new Float32Array(nv * 3);
	const spl = new Uint8Array(nv * 4);
	const lit = new Uint8Array(nv * 2);
	// light on a coarser grid (17 x 17), then spread over the vertices
	const LC = 16;
	const lg = new Float32Array((LC + 1) * (LC + 1) * 2);
	for (let j = 0; j <= LC; j++) {
		for (let i = 0; i <= LC; i++) {
			const gi = Math.round(i * N / LC) + 1, gj = Math.round(j * N / LC) + 1;
			const l = light(x0 + (gi - 1) * s, z0 + (gj - 1) * s, Math.max(hg[gj * M + gi], wl), size / LC, wl);
			lg[(j * (LC + 1) + i) * 2] = l[0];
			lg[(j * (LC + 1) + i) * 2 + 1] = l[1];
		}
	}
	const snowLine = P.snow * H.amp * 40;
	let hmin = 1e9, hmax = -1e9;
	for (let j = 0; j < V; j++) {
		for (let i = 0; i < V; i++) {
			const v = j * V + i;
			const g = (j + 1) * M + (i + 1);
			const h = hg[g];
			pos[v * 3] = i * s;
			pos[v * 3 + 1] = h;
			pos[v * 3 + 2] = j * s;
			hmin = Math.min(hmin, h);
			hmax = Math.max(hmax, h);
			// the parent's surface here (for a smooth change of detail): odd vertices sit halfway
			let hp = h;
			const oi = i & 1, oj = j & 1;
			if (oi && oj) hp = (hg[g - M - 1] + hg[g - M + 1] + hg[g + M - 1] + hg[g + M + 1]) * 0.25;
			else if (oi) hp = (hg[g - 1] + hg[g + 1]) * 0.5;
			else if (oj) hp = (hg[g - M] + hg[g + M]) * 0.5;
			hm[v] = hp;
			const gx = (hg[g + 1] - hg[g - 1]) / (2 * s);
			const gz = (hg[g + M] - hg[g - M]) / (2 * s);
			const il = 1 / Math.sqrt(gx * gx + 1 + gz * gz);
			const nx = -gx * il, ny = il, nz = -gz * il;
			nor[v * 3] = nx;
			nor[v * 3 + 1] = ny;
			nor[v * 3 + 2] = nz;
			// photographs: grass, rock, sand, snow (dirt is mixed into the grass by the shader)
			const ax = x0 + i * s, az = z0 + j * s;
			const nz1 = vn(ax * 0.004 + 7.1, az * 0.004 + 3.3);
			const nz2 = vn(ax * 0.021 + 1.7, az * 0.021 - 4.1);
			let rock = 1 - ss(0.62 + 0.08 * nz2, 0.82 + 0.06 * nz2, ny);
			let snow = ss(snowLine - 40 + 60 * nz1, snowLine + 30 + 60 * nz1, h) * ss(0.5, 0.75, ny);
			let sand = wl > -1e4 ? 1 - ss(wl + 1.5 + 2 * nz2, wl + 7 + 4 * nz1, h) : 0;
			if (P.real < 0.5 && (+P.dunes || 0) > 0) sand = Math.max(sand, 0.85);
			// bare worlds: lighter dust on the high ground
			if (+P.real > 0.5) sand = Math.max(sand, ss(0.35, 0.8, h / (H.amp * 40) + 0.2 * nz1) * 0.55);
			rock *= 1 - snow * 0.7;
			sand *= 1 - rock;
			let grass = Math.max(1 - rock - snow - sand, 0);
			const tot = rock + snow + sand + grass + 1e-6;
			spl[v * 4] = Math.round(grass / tot * 255);
			spl[v * 4 + 1] = Math.round(rock / tot * 255);
			spl[v * 4 + 2] = Math.round(sand / tot * 255);
			spl[v * 4 + 3] = Math.round(snow / tot * 255);
			// light from the coarse grid
			const fx = i / N * LC, fz = j / N * LC;
			const ci = Math.min(Math.floor(fx), LC - 1), cj = Math.min(Math.floor(fz), LC - 1);
			const tx = fx - ci, tz = fz - cj;
			for (let c = 0; c < 2; c++) {
				const a = lg[(cj * (LC + 1) + ci) * 2 + c], b = lg[(cj * (LC + 1) + ci + 1) * 2 + c];
				const cc = lg[((cj + 1) * (LC + 1) + ci) * 2 + c], d = lg[((cj + 1) * (LC + 1) + ci + 1) * 2 + c];
				lit[v * 2 + c] = Math.round(((a + (b - a) * tx) * (1 - tz) + (cc + (d - cc) * tx) * tz) * 255);
			}
		}
	}
	// skirt: a copy of each edge vertex hanging below it, so no gap shows between squares
	const drop = Math.max(size * 0.03, 4);
	const edge = [];
	for (let i = 0; i < N; i++) edge.push(i);                          // bottom row, left to right
	for (let j = 0; j < N; j++) edge.push(j * V + N);                  // right column
	for (let i = N; i > 0; i--) edge.push(N * V + i);                  // top row, right to left
	for (let j = N; j > 0; j--) edge.push(j * V);                      // left column
	for (let k = 0; k < edge.length; k++) {
		const src = edge[k], v = V * V + k;
		pos[v * 3] = pos[src * 3];
		pos[v * 3 + 1] = pos[src * 3 + 1] - drop;
		pos[v * 3 + 2] = pos[src * 3 + 2];
		hm[v] = hm[src] - drop;
		for (let c = 0; c < 3; c++) nor[v * 3 + c] = nor[src * 3 + c];
		for (let c = 0; c < 4; c++) spl[v * 4 + c] = spl[src * 4 + c];
		lit[v * 2] = lit[src * 2];
		lit[v * 2 + 1] = lit[src * 2 + 1];
	}
	return { id, pos, hm, nor, spl, lit, hmin: hmin - drop, hmax };
}

// a coarse map of the ground around a point (the sea uses it for its depth)
function heightmap(job) {
	const { id, cx, cz, span, n } = job;
	const out = new Float32Array(n * n);
	const s = span / (n - 1);
	for (let j = 0; j < n; j++) {
		for (let i = 0; i < n; i++) {
			out[j * n + i] = H.h(cx - span / 2 + i * s, cz - span / 2 + j * s, 6);
		}
	}
	return { id, hmap: out };
}

self.onmessage = (e) => {
	const m = e.data;
	if (m.type === 'planet') {
		P = m.planet;
		H = new Heights(P, m.seed);
		sun = m.sun;
		return;
	}
	if (m.type === 'sun') {
		sun = m.sun;
		return;
	}
	if (m.type === 'tile') {
		const r = build(m);
		self.postMessage({ type: 'tile', ...r }, [r.pos.buffer, r.hm.buffer, r.nor.buffer, r.spl.buffer, r.lit.buffer]);
	} else if (m.type === 'hmap') {
		const r = heightmap(m);
		self.postMessage({ type: 'hmap', ...r }, [r.hmap.buffer]);
	}
};
