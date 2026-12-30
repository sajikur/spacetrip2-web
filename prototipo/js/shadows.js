// Shadows in real time near the camera: a picture of depths seen from the sun, 1 km wide, drawn
// every frame with the ground and the ship. The ground and the sea read it with a soft filter;
// further away the ground keeps the shadows worked out when its squares were made.
import * as THREE from './three/three.module.js';

export const SHADOW_UNIFORMS = {
	uShM: { value: new THREE.Matrix4() },     // from the scene to the shadow picture
	uShTex: { value: null },
	uShP: { value: new THREE.Vector4(0, 1 / 2048, 8000, 0) }, // on, texel, depth range (m), -
};

export const SHADOW_GLSL = /* glsl */ `
precision highp sampler2DShadow;
uniform mat4 uShM;
uniform sampler2DShadow uShTex;
uniform vec4 uShP;
// how much sun reaches a point of the scene (1 lit, 0 in shadow); w: how much to trust it (0 at
// the edge of the shadow picture, where the shadows worked out in advance take over)
float shadowRT(vec3 wp, float ndl, out float w) {
	w = 0.0;
	if (uShP.x < 0.5) return 1.0;
	vec3 p = (uShM * vec4(wp, 1.0)).xyz * 0.5 + 0.5;
	vec2 e = min(p.xy, 1.0 - p.xy);
	w = smoothstep(0.0, 0.15, min(e.x, e.y)) * step(p.z, 1.0);
	if (w <= 0.0) return 1.0;
	// slope-scaled bias (in metres, turned into depth units)
	float tn = sqrt(max(1.0 - ndl * ndl, 0.0)) / max(ndl, 0.2);
	float bias = (0.18 + 0.35 * tn) / uShP.z;
	float z = p.z - bias;
	float k = uShP.y * 1.25;
	// four filtered taps in a rotated square: soft edges, no grain
	float s = texture(uShTex, vec3(p.xy + vec2(-0.6, -0.8) * k, z))
		+ texture(uShTex, vec3(p.xy + vec2(0.8, -0.6) * k, z))
		+ texture(uShTex, vec3(p.xy + vec2(0.6, 0.8) * k, z))
		+ texture(uShTex, vec3(p.xy + vec2(-0.8, 0.6) * k, z));
	return s * 0.25;
}
`;

export class SunShadow {
	constructor(size = 2048, half = 520) {
		this.size = size;
		this.half = half;
		this.range = 8000;
		this.rt = new THREE.WebGLRenderTarget(size, size, { depthBuffer: true });
		this.rt.depthTexture = new THREE.DepthTexture(size, size, THREE.UnsignedIntType);
		this.rt.depthTexture.compareFunction = THREE.LessEqualCompare;
		this.rt.depthTexture.minFilter = this.rt.depthTexture.magFilter = THREE.LinearFilter;
		this.cam = new THREE.OrthographicCamera(-half, half, half, -half, 1, this.range);
		this.depthMat = new THREE.MeshDepthMaterial();
		this.depthMat.colorWrite = false;
		SHADOW_UNIFORMS.uShTex.value = this.rt.depthTexture;
		SHADOW_UNIFORMS.uShP.value.set(0, 1 / size, this.range, 0);
		this._r = new THREE.Vector3();
		this._u = new THREE.Vector3();
		this._f = new THREE.Vector3();
		this._c = new THREE.Vector3();
		this.frustum = new THREE.Frustum();
		this._m = new THREE.Matrix4();
	}

	off() { SHADOW_UNIFORMS.uShP.value.x = 0; }

	// the depth picture must exist on the graphics card before anything reads it, even when
	// the shadows are off (at night), or the ground cannot be drawn at all
	init(renderer) {
		const old = renderer.getRenderTarget();
		renderer.setRenderTarget(this.rt);
		renderer.clear(true, true, false);
		renderer.setRenderTarget(old);
	}

	// where the picture is this frame: around a point ahead of the camera, snapped to its own
	// pixels so the edges of the shadows do not crawl as the camera moves
	place(center, sun) {
		const f = this._f.copy(sun).negate();
		const r = this._r.crossVectors(f, Math.abs(f.y) > 0.99 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(0, 1, 0)).normalize();
		const u = this._u.crossVectors(r, f).normalize();
		const tex = (this.half * 2) / this.size;
		let cr = center.dot(r), cu = center.dot(u);
		const cf = center.dot(f);
		cr = Math.round(cr / tex) * tex;
		cu = Math.round(cu / tex) * tex;
		const c = this._c.set(0, 0, 0).addScaledVector(r, cr).addScaledVector(u, cu).addScaledVector(f, cf);
		this.cam.position.copy(c).addScaledVector(f, -this.range * 0.5);
		this.cam.up.copy(u);
		this.cam.lookAt(c);
		this.cam.updateMatrixWorld();
		this.cam.updateProjectionMatrix();
		this._m.multiplyMatrices(this.cam.projectionMatrix, this.cam.matrixWorldInverse);
		this.frustum.setFromProjectionMatrix(this._m);
		SHADOW_UNIFORMS.uShM.value.copy(this._m);
	}

	// draw the depths: the ground (with its own vertex shader, so the shadows match what is drawn),
	// then the ship
	render(renderer, scene, terrain, ship, hide) {
		const old = renderer.getRenderTarget();
		const oldClear = renderer.autoClear;
		for (const o of hide) o.visible = false;
		renderer.setRenderTarget(this.rt);
		renderer.autoClear = true;
		renderer.clear(false, true, false);
		renderer.autoClear = false;
		terrain.forShadow(this.frustum, true);
		this.cam.layers.set(0);
		renderer.render(scene, this.cam);
		terrain.forShadow(this.frustum, false);
		{
			// the ship (layer 2) and the trees and rocks (layer 3)
			const plumes = (ship && ship.userData.plumes) || [];
			for (const p of plumes) p.visible = false;
			scene.overrideMaterial = this.depthMat;
			this.cam.layers.set(2);
			this.cam.layers.enable(3);
			renderer.render(scene, this.cam);
			scene.overrideMaterial = null;
			for (const p of plumes) p.visible = true;
		}
		for (const o of hide) o.visible = true;
		renderer.autoClear = oldClear;
		renderer.setRenderTarget(old);
		SHADOW_UNIFORMS.uShP.value.x = 1;
	}
}
