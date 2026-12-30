// Height of the ground: the same function as Spacetrip2 (godot/scripts/heights.gd), ported to
// JavaScript. It runs in the terrain workers (geometry, light, shadows) and on the main thread
// (the ship keeps clear of the ground). Distances in metres; one design unit is 40 m.

export const UNIT = 40.0;

// integer hash of a lattice point, uint32 arithmetic (as t_hsh / Heights.hsh)
export function hsh(x, y) {
	const qx = x | 0;
	const qy = y | 0;
	let h = Math.imul(qx, 1597334677) ^ Math.imul(qy, 3812015801 | 0);
	h = Math.imul(h ^ (h >>> 16), 2146121005);
	h = Math.imul(h ^ (h >>> 15), 2221713035 | 0);
	h = h ^ (h >>> 16);
	return (h >>> 8) / 16777216.0;
}

// value noise -1..1
export function vn(x, y) {
	const ix = Math.floor(x), iy = Math.floor(y);
	const fx = x - ix, fy = y - iy;
	const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
	const a = hsh(ix, iy), b = hsh(ix + 1, iy), c = hsh(ix, iy + 1), d = hsh(ix + 1, iy + 1);
	const m1 = a + (b - a) * ux, m2 = c + (d - c) * ux;
	return (m1 + (m2 - m1) * uy) * 2 - 1;
}

// value noise with its slope: writes [v, dv/dx, dv/dy] into out
function vnd(x, y, out) {
	const ix = Math.floor(x), iy = Math.floor(y);
	const fx = x - ix, fy = y - iy;
	const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
	const dux = 6 * fx * (1 - fx), duy = 6 * fy * (1 - fy);
	const a = hsh(ix, iy), b = hsh(ix + 1, iy), c = hsh(ix, iy + 1), d = hsh(ix + 1, iy + 1);
	const k1 = b - a, k2 = c - a, k3 = a - b - c + d;
	out[0] = (a + k1 * ux + k2 * uy + k3 * ux * uy) * 2 - 1;
	out[1] = dux * (k1 + k3 * uy) * 2;
	out[2] = duy * (k2 + k3 * ux) * 2;
}

function ss(a, b, x) {
	const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
	return t * t * (3 - 2 * t);
}

export class Heights {
	constructor(p, seed) {
		this.amp = +p.amp;
		this.freq = +p.freq;
		this.ridge = +p.ridge;
		this.warp = +p.warp;
		this.water = +p.water;
		this.ero = +(p.ero || 0);
		this.valley = +(p.valley || 0);
		this.dunes = +(p.dunes || 0);
		this.crater = +(p.crater || 0);
		this.cfreq = +(p.cfreq || 0.05);
		this.cdeg = +(p.cdeg ?? 0.3);
		this.terr = +(p.terr || 0);
		this.plain = p.plain !== undefined ? +p.plain : -100;
		this.blades = +(p.blades || 0);
		this.sx = seed[0];
		this.sy = seed[1];
		this._a = new Float64Array(3);
		this._b = new Float64Array(3);
		this._c = new Float64Array(3);
	}

	waterLevel() {
		return this.water * this.amp * UNIT;
	}

	// slope of the first four octaves (which way is downhill), design units
	_dirGrad(x, z) {
		const wx = this._a, wy = this._b, nv = this._c;
		let px = x * this.freq + this.sx, py = z * this.freq + this.sy;
		vnd(px * 0.35 + 3.1, py * 0.35 + 7.7, wx);
		vnd(px * 0.35 - 5.3, py * 0.35 + 1.9, wy);
		const w = this.warp;
		const pwx = px + w * wx[0], pwy = py + w * wy[0];
		const j00 = 1 + w * 0.35 * wx[1], j10 = w * 0.35 * wy[1];
		const j01 = w * 0.35 * wx[2], j11 = 1 + w * 0.35 * wy[2];
		vnd(pwx * 0.07 + 13.0, pwy * 0.07 - 21.0, nv);
		const sq = nv[0] * 0.5 + 0.5;
		const kq = Math.min(Math.max((sq - 0.15) / 0.7, 0), 1);
		const reg = kq * kq * (3 - 2 * kq);
		let drx = 0, dry = 0;
		if (sq > 0.15 && sq < 0.85) {
			const k = (6 * kq * (1 - kq) / 0.7) * 0.5 * 0.07;
			drx = nv[1] * k;
			dry = nv[2] * k;
		}
		const rid = this.ridge * (0.4 + 0.6 * reg);
		const dridx = drx * this.ridge * 0.6, dridy = dry * this.ridge * 0.6;
		let a = 0, gax = 0, gay = 0, b = 0.5;
		let pix = pwx, piy = pwy;
		let m00 = 1, m01 = 0, m10 = 0, m11 = 1;
		for (let i = 0; i < 4; i++) {
			vnd(pix, piy, nv);
			const n = nv[0];
			const r = 1 - Math.abs(n);
			const dterm = 1 - rid - 4 * r * Math.sign(n) * rid;
			const gnx = m00 * nv[1] + m10 * nv[2], gny = m01 * nv[1] + m11 * nv[2];
			const term = n + (r * r * 2 - 1 - n) * rid;
			const q = r * r * 2 - 1 - n;
			const gtx = dterm * gnx + q * dridx, gty = dterm * gny + q * dridy;
			let wv = 1, dwx = 0, dwy = 0;
			if (i >= 2 && this.valley > 0) {
				let w0 = 0.4 + 1.2 * a;
				if (w0 < 0.12) w0 = 0.12;
				else if (w0 > 1) w0 = 1;
				else { dwx = 1.2 * gax * this.valley; dwy = 1.2 * gay * this.valley; }
				wv = 1 + (w0 - 1) * this.valley;
			}
			gax += b * (wv * gtx + term * dwx);
			gay += b * (wv * gty + term * dwy);
			a += b * wv * term;
			b *= 0.5;
			const nx = (0.8 * pix + 0.6 * piy) * 2.03, ny = (-0.6 * pix + 0.8 * piy) * 2.03;
			pix = nx; piy = ny;
			const n00 = (0.8 * m00 + 0.6 * m10) * 2.03, n01 = (0.8 * m01 + 0.6 * m11) * 2.03;
			const n10 = (-0.6 * m00 + 0.8 * m10) * 2.03, n11 = (-0.6 * m01 + 0.8 * m11) * 2.03;
			m00 = n00; m01 = n01; m10 = n10; m11 = n11;
		}
		const gtx = 0.4 * drx + gax * (0.35 + 0.85 * reg) + a * 0.85 * drx;
		const gty = 0.4 * dry + gay * (0.35 + 0.85 * reg) + a * 0.85 * dry;
		return [(j00 * gtx + j10 * gty) * this.freq, (j01 * gtx + j11 * gty) * this.freq];
	}

	// one size of rain gully: [value -1..1, slope x, slope z]
	_gully(x, z, s, dx, dz, k) {
		const px = x / s, pz = z / s;
		const sx = -dz, sz = dx;
		const ix = Math.floor(px), iz = Math.floor(pz);
		const fx = px - ix, fz = pz - iz;
		let v = 0, dvx = 0, dvz = 0, w = 1e-3, dwx = 0, dwz = 0;
		for (let yy = -1; yy <= 1; yy++) {
			for (let xx = -1; xx <= 1; xx++) {
				const cx = ix + xx + 17 * k, cz = iz + yy + 53 * k;
				const ddx = fx - xx - hsh(cx, cz);
				const ddz = fz - yy - hsh(cx + 31, cz + 17);
				const r2 = ddx * ddx + ddz * ddz;
				if (r2 < 2.25) {
					const q = 1 - r2 / 2.25;
					const wt = q * q;
					const dwtx = -4 * q * ddx / 2.25, dwtz = -4 * q * ddz / 2.25;
					const an = (ddx * sx + ddz * sz) * 6.2831853;
					const ca = Math.cos(an), sa = Math.sin(an) * 6.2831853;
					v += ca * wt;
					dvx += ca * dwtx - sa * sx * wt;
					dvz += ca * dwtz - sa * sz * wt;
					w += wt;
					dwx += dwtx;
					dwz += dwtz;
				}
			}
		}
		const sv = v / w;
		return [sv, (dvx - sv * dwx) / (w * s), (dvz - sv * dwz) / (w * s)];
	}

	_erosion(x, z, t, n) {
		const wl = this.water * this.amp * UNIT;
		const shore = ss(wl + 8, wl + 90, t * this.amp * UNIT);
		if (shore <= 0) return 0;
		const gd = this._dirGrad(x, z);
		let acc = 0, gx = gd[0], gz = gd[1];
		const S = [9.0, 3.6, 1.4], D = [0.07, 0.075, 0.07];
		for (let k = 0; k < Math.min(n, 3); k++) {
			const s = S[k];
			const dd = D[k] * s / this.amp * this.ero;
			const gl = Math.sqrt(gx * gx + gz * gz);
			const sl = gl * this.amp;
			if (sl > 0.06) {
				const gv = this._gully(x, z, s, gx / gl, gz / gl, k);
				const su = Math.sqrt((1 - gv[0]) * 0.5 + 0.006);
				const m = ss(0.06, 0.45, sl) * shore * dd;
				acc += m * (1 - 2 * su - 0.1);
				gx += m * (0.5 / su) * gv[1];
				gz += m * (0.5 / su) * gv[2];
			}
		}
		return acc;
	}

	// one grid of craters (same as heights.gd _crat1)
	_crat1(px, py, k) {
		const cx = Math.floor(px), cy = Math.floor(py);
		const fx = px - cx, fy = py - cy;
		const h3 = hsh(cx + k * 13 + 71, cy + k * 29 + 3);
		if (h3 < 0.42) return 0;
		const h1 = hsh(cx + k * 17, cy + k * 5);
		const h2 = hsh(cx + k * 3 + 31, cy + k * 11 + 7);
		const h4 = hsh(cx + k * 7 + 11, cy + k * 19 + 53);
		const r = 0.1 + 0.18 * (h3 - 0.42) / 0.58;
		const dx = fx - (0.3 + 0.4 * h1), dy = fy - (0.3 + 0.4 * h2);
		const an = Math.atan2(dy, dx);
		const d = Math.sqrt(dx * dx + dy * dy) / (r * (1 + 0.07 * Math.sin(an * 3 + h1 * 20) + 0.04 * Math.sin(an * 7 + h2 * 30)));
		const age = h4 + (1 - h4) * this.cdeg;
		const big = ss(0.16, 0.26, r);
		const depth = (0.42 + (0.1 - 0.42) * age) * (1 - 0.4 * big);
		const n = (2 + 3 * big) * (1 - 0.3 * age);
		const rimH = 0.09 + (0.015 - 0.09) * age;
		let h;
		if (d < 1) h = -depth * (1 - Math.pow(d, n)) + rimH * Math.pow(d, 6) + big * (1 - age) * 0.12 * Math.exp(-d * d * 40);
		else h = rimH * Math.pow(d, -3) * ss(2.3, 1.4, d);
		return h * r;
	}

	_craters(px, py) {
		const ax = 0.8 * px + 0.6 * py, ay = -0.6 * px + 0.8 * py;
		const bx = 0.8 * ax + 0.6 * ay, by = -0.6 * ax + 0.8 * ay;
		return this._crat1(px, py, 1) + this._crat1(ax * 2.3 + 5.3, ay * 2.3 + 1.7, 2) * 0.43
			+ this._crat1(bx * 5.1 - 3.1, by * 5.1 + 9.2, 3) * 0.2 + this._crat1(ax * 11.3 + 7.7, ay * 11.3 - 4.1, 4) * 0.09;
	}

	// Pluto's bladed ridges
	_blades(x, z, reg) {
		const zone = ss(0.05, 0.4, vn(x * 0.011 + 41, z * 0.011 - 7)) * reg;
		if (zone <= 0) return 0;
		const ph = x + z * 0.28 + vn(x * 0.018 + 5, z * 0.018 + 9) * 4;
		let c = 0.5 + 0.5 * Math.cos(ph);
		c = c * c; c = c * c;
		const sg = ss(-0.35, 0.35, vn(x * 0.12 + 17, z * 0.035 + 3));
		return this.blades * 1.6 * c * sg * zone / this.amp;
	}

	// height in design units at design coordinates; oct = layers of relief
	heightU(x, z, oct) {
		let px = x * this.freq + this.sx, py = z * this.freq + this.sy;
		const wx = vn(px * 0.35 + 3.1, py * 0.35 + 7.7);
		const wy = vn(px * 0.35 - 5.3, py * 0.35 + 1.9);
		px += this.warp * wx;
		py += this.warp * wy;
		const reg = ss(0.15, 0.85, vn(px * 0.07 + 13.0, py * 0.07 - 21.0) * 0.5 + 0.5);
		const rid = this.ridge * (0.4 + 0.6 * reg);
		let a = 0, b = 0.5;
		for (let i = 0; i < oct; i++) {
			const n = vn(px, py);
			const r = 1 - Math.abs(n);
			let w = 1;
			if (i >= 2 && this.valley > 0) w = 1 + (Math.min(Math.max(0.4 + 1.2 * a, 0.12), 1) - 1) * this.valley;
			a += b * w * (n + (r * r * 2 - 1 - n) * rid);
			b *= 0.5;
			const nx = (0.8 * px + 0.6 * py) * 2.03, ny = (-0.6 * px + 0.8 * py) * 2.03;
			px = nx; py = ny;
		}
		let t = (-0.15 + 0.4 * reg) + a * (0.35 + 0.85 * reg);
		if (this.ero > 0 && oct >= 5) t += this._erosion(x, z, t, oct >= 8 ? 3 : (oct >= 6 ? 2 : 1));
		if (this.crater > 0) t += this.crater * this._craters(x * this.cfreq + this.sx * 3.1, z * this.cfreq + this.sy * 3.1) / (this.cfreq * this.amp);
		if (this.dunes > 0) {
			const qx = x * 0.4, qz = z * 0.4;
			const dn = Math.sin((0.8 * qx + 0.6 * qz) * 2.5 + vn(qx * 0.15 + this.sx, qz * 0.15 + this.sy) * 5);
			t += this.dunes * (1 - Math.abs(dn)) * 0.25 / this.amp * (1 - reg);
		}
		if (this.blades > 0) t += this._blades(x, z, reg);
		if (this.plain > -50) {
			const k = Math.min(Math.max(0.5 + 0.5 * (t - this.plain) / 0.06, 0), 1);
			t = this.plain + (t - this.plain) * k + 0.06 * k * (1 - k);
		}
		if (this.terr > 0) {
			const hh = t * this.terr, fl = Math.floor(hh), fr = hh - fl;
			t = t + ((fl + ss(0.3, 0.7, fr)) / this.terr - t) * 0.85;
		}
		return t * this.amp;
	}

	// ground height in metres at absolute metres
	h(x, z, oct = 8) {
		return this.heightU(x / UNIT, z / UNIT, oct) * UNIT;
	}

	// what the ship must stay above (water counts as ground)
	ground(x, z) {
		return Math.max(this.h(x, z), this.waterLevel());
	}

	// how many layers of relief a sample spacing of `m` metres can show
	octFor(m) {
		const lam0 = UNIT / this.freq;
		return Math.min(10, Math.max(4, Math.floor(Math.log2(lam0 / (m * 2.5))) + 1));
	}
}
