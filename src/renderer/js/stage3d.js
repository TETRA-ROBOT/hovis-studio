// What every 3D view of the app shares: renderer, lights, floor, a small orbit control and picking.
// It draws only when something changed and the view is on screen, so an open but hidden view costs nothing.
import * as THREE from '../../../node_modules/three/build/three.module.js';
import { pinch } from './common/pinch.js';

/**
 * The floor: 50 mm squares that fade out with the distance. Drawn square by square, because a line
 * that runs past the camera is lost on some graphics drivers.
 */
function floorGrid(size = 2400, step = 50) {
  const half = size / 2;
  const position = [];
  const color = [];
  const point = (x, z, strong) => {
    position.push(x, 0, z);
    const fade = Math.max(0, 1 - Math.hypot(x, z) / half);
    color.push(...(strong ? [0.32, 0.38, 0.5] : [0.5, 0.56, 0.68]), fade * (strong ? 0.75 : 0.5));
  };
  for (let a = -half; a <= half; a += step) {
    for (let b = -half; b < half; b += step) {
      point(a, b, a === 0);
      point(a, b + step, a === 0);
      point(b, a, a === 0);
      point(b + step, a, a === 0);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(color, 4));
  return new THREE.LineSegments(g, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false }));
}

export class Stage3D {
  /** @param {HTMLElement} host */
  constructor(host) {
    this.host = host;
    this.canvas = document.createElement('canvas');
    host.append(this.canvas);
    try {
      this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
      this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
      this.renderer.shadowMap.enabled = true;
      this.renderer.shadowMap.type = THREE.PCFShadowMap;
    } catch {
      // No WebGL on this computer: the rest of the app still works, only the picture is missing.
      this.renderer = null;
      const note = document.createElement('p');
      note.className = 'no-3d';
      note.textContent = '이 컴퓨터에서는 3D 그림을 그릴 수 없어요. 그래픽 드라이버를 확인해 주세요.';
      host.append(note);
    }
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(35, 1, 5, 20000);
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0xd9d6cf, 2.1));
    this.sun = new THREE.DirectionalLight(0xfffaf0, 1.9);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0005;
    this.sun.shadow.normalBias = 1.2;
    this.sun.shadow.radius = 5;
    this.scene.add(this.sun, this.sun.target);
    const back = new THREE.DirectionalLight(0xe8f0ff, 0.8);
    back.position.set(-500, 300, -600);
    this.scene.add(back);
    this.grid = floorGrid();
    this.scene.add(this.grid);
    this.shade = new THREE.Mesh(new THREE.PlaneGeometry(2400, 2400), new THREE.ShadowMaterial({ opacity: 0.16, depthWrite: false }));
    this.shade.rotation.x = -Math.PI / 2;
    this.shade.receiveShadow = true;
    this.scene.add(this.shade);
    this.robotGroup = new THREE.Group();
    this.scene.add(this.robotGroup);
    this.orbit = { theta: 0.5, phi: 1.2, dist: 900, target: new THREE.Vector3(0, 0, 0) };
    this.placeSun(new THREE.Vector3(), 500);
    this.installControls();
    new ResizeObserver(() => this.resize()).observe(host);
    this.resize();
    const loop = () => {
      requestAnimationFrame(loop);
      if (!this.dirty || !this.renderer || !this.host.clientWidth) return;
      this.dirty = false;
      this.beforeRender?.();
      this.renderer.render(this.scene, this.camera);
    };
    loop();
  }

  /** Something changed: draw again on the next frame. */
  invalidate() {
    this.dirty = true;
  }

  /** Empties a group and frees what it had on the graphics card. @param {THREE.Group} group */
  empty(group) {
    group.traverse((o) => {
      const m = /** @type {any} */ (o);
      m.geometry?.dispose();
      m.material?.dispose?.();
    });
    group.clear();
    this.invalidate();
  }

  resize() {
    const w = this.host.clientWidth || 1;
    const h = this.host.clientHeight || 1;
    this.renderer?.setSize(w, h, false);
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.updateCamera();
  }

  updateCamera() {
    const o = this.orbit;
    o.phi = Math.max(0.05, Math.min(Math.PI - 0.05, o.phi));
    this.camera.position.set(
      o.target.x + o.dist * Math.sin(o.phi) * Math.sin(o.theta),
      o.target.y + o.dist * Math.cos(o.phi),
      o.target.z + o.dist * Math.sin(o.phi) * Math.cos(o.theta),
    );
    this.camera.lookAt(o.target);
    this.invalidate();
  }

  /** @param {'front'|'side'|'back'|'top'} name */
  view(name) {
    const o = this.orbit;
    if (name === 'front') { o.theta = 0; o.phi = 1.35; }
    if (name === 'side') { o.theta = Math.PI / 2; o.phi = 1.35; }
    if (name === 'back') { o.theta = Math.PI; o.phi = 1.35; }
    if (name === 'top') { o.theta = 0; o.phi = 0.06; }
    this.updateCamera();
  }

  /** The light that throws the shadow follows the robot, so small and big robots both get a sharp one. */
  placeSun(center, size) {
    this.sun.position.set(center.x + size * 0.9, center.y + size * 2, center.z + size * 1.5);
    this.sun.target.position.copy(center);
    const cam = this.sun.shadow.camera;
    cam.left = cam.bottom = -size * 1.3;
    cam.right = cam.top = size * 1.3;
    cam.near = 1;
    cam.far = size * 6;
    cam.updateProjectionMatrix();
  }

  /** Floor under the feet, camera on the robot. @param {THREE.Box3} box @param {{ floor?: number, zoom?: number, theta?: number, phi?: number }} [o] */
  frameBox(box, o = {}) {
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const longest = Math.max(size.x, size.y, size.z);
    const floor = o.floor ?? box.min.y;
    this.grid.position.set(center.x, floor, center.z);
    this.shade.position.set(center.x, floor - 0.5, center.z);
    this.orbit.target.copy(center);
    this.orbit.dist = longest * (o.zoom ?? 2.6);
    this.orbit.theta = o.theta ?? 0.45;
    this.orbit.phi = o.phi ?? 1.25;
    this.placeSun(center, longest);
    this.updateCamera();
  }

  installControls() {
    const el = this.canvas;
    let drag = null;
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    el.addEventListener('pointerdown', (e) => {
      drag = { x: e.clientX, y: e.clientY, button: e.button, shift: e.shiftKey, moved: false };
      el.setPointerCapture(e.pointerId);
    });
    el.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const dx = e.clientX - drag.x;
      const dy = e.clientY - drag.y;
      if (Math.abs(dx) + Math.abs(dy) > 2) drag.moved = true;
      drag.x = e.clientX;
      drag.y = e.clientY;
      if (drag.button === 2 || drag.button === 1 || drag.shift) this.pan(dx, dy);
      else {
        this.orbit.theta -= dx * 0.01;
        this.orbit.phi -= dy * 0.01;
      }
      this.updateCamera();
    });
    el.addEventListener('pointerup', (e) => {
      if (drag && !drag.moved && drag.button === 0) this.pick(e);
      drag = null;
    });
    el.addEventListener('pointercancel', () => { drag = null; });
    el.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.zoom(e.deltaY > 0 ? 1.1 : 0.9);
      this.updateCamera();
    }, { passive: false });
    pinch(el, ({ ratio, dx, dy }) => {
      this.zoom(1 / ratio);
      this.pan(dx, dy);
      this.updateCamera();
    });
  }

  /** @param {number} factor below 1 comes closer */
  zoom(factor) { this.orbit.dist = Math.max(150, Math.min(5000, this.orbit.dist * factor)); }

  /** Moves the point the camera looks at, by a distance on the screen. */
  pan(dx, dy) {
    const s = this.orbit.dist / 900;
    const right = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 0);
    const up = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 1);
    this.orbit.target.addScaledVector(right, -dx * s).addScaledVector(up, dy * s);
  }

  /** The nearest robot part under the mouse, or null. @param {PointerEvent} e @param {(o: THREE.Object3D) => boolean} wanted */
  hit(e, wanted) {
    const rect = this.canvas.getBoundingClientRect();
    const mouse = new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(mouse, this.camera);
    return ray.intersectObjects(this.robotGroup.children, true).find((h) => wanted(h.object))?.object ?? null;
  }

  /** @param {PointerEvent} e */
  pick(e) {}
}
