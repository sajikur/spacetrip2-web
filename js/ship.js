// The ship: a small original fighter built from simple shapes (no outside model), with glowing
// engines. It points along -Z, wings along X.
import * as THREE from './three/three.module.js';

function wing(span, root, tip, sweep, thick) {
	// a flat wing from the side of the hull to its tip, as a thin extruded outline (span < 0 for
	// the left side: drawn mirrored, so its faces stay the right way out)
	const s = new THREE.Shape();
	s.moveTo(0, -root / 2);
	s.lineTo(span, -root / 2 + sweep);
	s.lineTo(span, -root / 2 + sweep + tip);
	s.lineTo(0, root / 2);
	s.closePath();
	const g = new THREE.ExtrudeGeometry(s, { depth: thick, bevelEnabled: true, bevelThickness: thick * 0.4, bevelSize: thick * 0.5, bevelSegments: 1 });
	g.rotateX(Math.PI / 2);
	g.translate(0, thick / 2, 0);
	return g;
}

export function makeShip() {
	const ship = new THREE.Group();
	const hull = new THREE.MeshStandardMaterial({ color: 0xdfe5ee, metalness: 0.35, roughness: 0.38 });
	const dark = new THREE.MeshStandardMaterial({ color: 0x27303d, metalness: 0.5, roughness: 0.45 });
	const accent = new THREE.MeshStandardMaterial({ color: 0x2f6fe0, metalness: 0.3, roughness: 0.4 });
	const glass = new THREE.MeshStandardMaterial({ color: 0x2c5a86, metalness: 0.15, roughness: 0.06, envMapIntensity: 1.6 });
	const glow = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.55, 0.8, 1.6) });
	// hull: a lathe (round) profile, nose at -Z
	const prof = [];
	const L = 11;
	for (let i = 0; i <= 20; i++) {
		const t = i / 20;
		const r = Math.pow(Math.sin(Math.min(t * 1.35, 1) * Math.PI / 2), 0.7) * 0.95 * (1 - 0.25 * t);
		prof.push(new THREE.Vector2(Math.max(r, 0.02), t * L - L * 0.55));
	}
	const hg = new THREE.LatheGeometry(prof, 20);
	hg.rotateX(-Math.PI / 2);
	hg.scale(1, 0.72, 1);
	const h = new THREE.Mesh(hg, hull);
	ship.add(h);
	// canopy
	const cg = new THREE.SphereGeometry(0.55, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2);
	cg.scale(1, 0.75, 2.4);
	const can = new THREE.Mesh(cg, glass);
	can.position.set(0, 0.5, -2.6);
	ship.add(can);
	// wings, swept, with blue tips
	for (const sgn of [-1, 1]) {
		const wg = wing(sgn * 4.6, 4.2, 1.3, 3.0, 0.12);
		const w = new THREE.Mesh(wg, hull);
		w.position.set(sgn * 0.6, -0.15, 1.6);
		ship.add(w);
		const tip = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.18, 1.5), accent);
		tip.position.set(sgn * 5.2, -0.1, 1.6 + 3.0 - 2.1 + 0.6);
		ship.add(tip);
		// tail fins, leaning out
		const fg = wing(sgn * 1.9, 2.2, 0.8, 1.5, 0.1);
		const f = new THREE.Mesh(fg, hull);
		f.rotation.z = sgn * (Math.PI / 2 - 0.35);
		f.position.set(sgn * 0.45, 0.35, 3.6);
		ship.add(f);
		// engines
		const eg = new THREE.CylinderGeometry(0.42, 0.5, 2.6, 16);
		eg.rotateX(Math.PI / 2);
		const e = new THREE.Mesh(eg, dark);
		e.position.set(sgn * 1.05, -0.2, 4.0);
		ship.add(e);
		const ng = new THREE.CircleGeometry(0.36, 16);
		const n = new THREE.Mesh(ng, glow);
		n.position.set(sgn * 1.05, -0.2, 5.32);
		ship.add(n);
		// the exhaust: a soft cone that grows with the thrust
		const xg = new THREE.ConeGeometry(0.34, 3.2, 12, 1, true);
		xg.rotateX(-Math.PI / 2);
		xg.translate(0, 0, 1.6);
		const xm = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.35, 0.6, 1.4), transparent: true, opacity: 0.45, blending: THREE.AdditiveBlending, depthWrite: false });
		const x = new THREE.Mesh(xg, xm);
		x.position.set(sgn * 1.05, -0.2, 5.35);
		ship.add(x);
		(ship.userData.plumes ||= []).push(x);
	}
	ship.userData.radius = 6;
	return ship;
}
