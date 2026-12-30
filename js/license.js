// Activation of the web version, the same scheme as Spacetrip2 (godot/scripts/license.gd):
// ID = base32(SHA-256("spacetrip:" + "web:" + a random seed kept by this browser))[:16] in groups
// of four; the code is the Ed25519 signature of the ID (checked with tweetnacl, public key only).
// The seed and a code already accepted by the previous web version (kept by Godot in this
// browser's IndexedDB) are reused, so an activation already given keeps working.
// Ideato da Mario Spiezio.

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const PUB_HEX = '3291391b728a256e141074ece5da071a43c42f8e4391e65a11875f9320caa478';
const K_SEED = 'spacetrip_seme', K_CODE = 'spacetrip_codice';

const hex = (s) => { const a = new Uint8Array(s.length / 2); for (let i = 0; i < a.length; i++) a[i] = parseInt(s.substr(2 * i, 2), 16); return a; };

// a file of the previous version (Godot keeps user:// in IndexedDB "/userfs", store FILE_DATA)
function godotFile(name) {
	return new Promise((res) => {
		try {
			const rq = indexedDB.open('/userfs');
			rq.onerror = () => res(null);
			rq.onupgradeneeded = () => { rq.transaction.abort(); res(null); };
			rq.onsuccess = () => {
				const db = rq.result;
				try {
					const tx = db.transaction('FILE_DATA', 'readonly');
					const g = tx.objectStore('FILE_DATA').get('/userfs/' + name);
					g.onsuccess = () => {
						const v = g.result;
						db.close();
						if (!v || !v.contents) return res(null);
						res(new TextDecoder().decode(v.contents));
					};
					g.onerror = () => { db.close(); res(null); };
				} catch (e) { db.close(); res(null); }
			};
		} catch (e) { res(null); }
	});
}

const store = {
	get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
	set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* private mode */ } },
};

async function seed() {
	let s = store.get(K_SEED);
	if (s) return s;
	const old = await godotFile('id_browser.cfg');
	const m = old && old.match(/seme\s*=\s*"([0-9a-f]+)"/);
	if (m) s = m[1];
	if (!s) s = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
	store.set(K_SEED, s);
	return s;
}

export async function deviceId() {
	const s = await seed();
	const dg = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('spacetrip:web:' + s)));
	let out = '', buf = 0, bits = 0;
	for (const b of dg) {
		buf = ((buf << 8) | b) & 0xffff;
		bits += 8;
		while (bits >= 5 && out.length < 16) { bits -= 5; out += B32[(buf >> bits) & 31]; }
		if (out.length >= 16) break;
	}
	return out.match(/.{4}/g).join('-');
}

export const clean = (c) => (c || '').toUpperCase().replace(/[^A-Z2-7]/g, '');

function b32decode(s) {
	const out = [];
	let buf = 0, bits = 0;
	for (const ch of s) {
		const v = B32.indexOf(ch);
		if (v < 0) continue;
		buf = ((buf << 5) | v) & 0xffff;
		bits += 5;
		if (bits >= 8) { bits -= 8; out.push((buf >> bits) & 255); }
	}
	return new Uint8Array(out);
}

export async function verify(code) {
	const sig = b32decode(clean(code));
	if (sig.length < 64 || !window.nacl) return false;
	try {
		return window.nacl.sign.detached.verify(new TextEncoder().encode(await deviceId()), sig.slice(0, 64), hex(PUB_HEX));
	} catch (e) { return false; }
}

export async function isUnlocked() {
	const c = store.get(K_CODE);
	if (c && await verify(c)) return true;
	const old = await godotFile('attivazione.cfg');
	const m = old && old.match(/codice\s*=\s*"([A-Za-z2-7=\-]+)"/);
	if (m && await verify(m[1])) { store.set(K_CODE, clean(m[1])); return true; }
	return false;
}

export async function tryUnlock(code) {
	if (!(await verify(code))) return false;
	store.set(K_CODE, clean(code));
	return true;
}

// the activation screen: shown alone until the right code is given
export async function gate() {
	// on the author's own computer (local tests) there is nothing to unlock
	if (location.hostname === 'localhost' || location.hostname === '127.0.0.1') return;
	if (await isUnlocked()) return;
	const el = document.getElementById('lock');
	const id = await deviceId();
	document.getElementById('lk-id').textContent = id;
	el.hidden = false;
	document.getElementById('lk-share').onclick = async () => {
		const text = `Spacetrip: codice del mio browser ${id}`;
		try {
			if (navigator.share) await navigator.share({ text });
			else { await navigator.clipboard.writeText(id); document.getElementById('lk-msg').textContent = 'ID copiato.'; }
		} catch (e) { /* cancelled */ }
	};
	return new Promise((res) => {
		document.getElementById('lk-go').onclick = async () => {
			const ok = await tryUnlock(document.getElementById('lk-code').value);
			if (ok) { el.hidden = true; res(); }
			else document.getElementById('lk-msg').textContent = 'Codice non valido per questo browser.';
		};
	});
}
