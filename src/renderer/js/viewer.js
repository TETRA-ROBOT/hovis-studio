// 3D view of the robot: three.js scene, a small orbit control and joint picking.
import * as THREE from '../../../node_modules/three/build/three.module.js';

const { solve } = globalThis.HovisDesign;
/** Kit parts with this model only carry a transform (core/kit.js). */
const GHOST = 99;

/**
 * Joint angle of a servo position: 0 deg at the centre position, turning the other way when the
 * motor's dir is 1. This is DR-SIM's evdToAngle/angleToEvd; the angle drives the 3D joint as is.
 * A motor's initAngle is not an offset: it is the angle of DR-SIM's starting pose (see initPoseRaw).
 */
export function rawToDeg(motor, raw) {
  const sign = motor.dir ? -1 : 1;
  return (sign * (raw - motor.center) * motor.mechAngle) / motor.mechMove;
}
export function degToRaw(motor, deg) {
  const sign = motor.dir ? -1 : 1;
  return Math.round(motor.center + (sign * deg * motor.mechMove) / motor.mechAngle);
}
/** Servo position of DR-SIM's starting pose (CRenderWnd.InitAxisAngle sets every joint to initAngle). */
export function initPoseRaw(motor) {
  return degToRaw(motor, motor.initAngle || 0);
}

function argbColor(argb) {
  const v = argb >>> 0;
  return new THREE.Color(((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255);
}

export class Viewer {
  /** @param {HTMLElement} host */
  constructor(host) {
    this.host = host;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(window.devicePixelRatio);
    host.appendChild(this.renderer.domElement);
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0xeef2f9);
    this.camera = new THREE.PerspectiveCamera(35, 1, 5, 20000);
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x8899aa, 1.6));
    const sun = new THREE.DirectionalLight(0xffffff, 1.6);
    sun.position.set(400, 900, 700);
    this.scene.add(sun);
    const back = new THREE.DirectionalLight(0xffffff, 0.5);
    back.position.set(-500, 300, -600);
    this.scene.add(back);
    this.grid = new THREE.GridHelper(1200, 24, 0x9aa6bf, 0xc9d1e0);
    this.scene.add(this.grid);
    this.robotGroup = new THREE.Group();
    this.scene.add(this.robotGroup);
    this.orbit = { theta: 0.5, phi: 1.2, dist: 900, target: new THREE.Vector3(0, 0, 0) };
    /** @type {{ object: THREE.Object3D, joint: number, meshes: THREE.Mesh[] }[]} */
    this.nodes = [];
    this.robot = null;
    this.selected = -1;
    this.onPick = (joint) => {};
    this.installControls();
    new ResizeObserver(() => this.resize()).observe(host);
    this.resize();
    const loop = () => {
      this.renderer.render(this.scene, this.camera);
      requestAnimationFrame(loop);
    };
    loop();
  }

  resize() {
    const w = this.host.clientWidth || 1;
    const h = this.host.clientHeight || 1;
    this.renderer.setSize(w, h, false);
    this.renderer.domElement.style.width = `${w}px`;
    this.renderer.domElement.style.height = `${h}px`;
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

  installControls() {
    const el = this.renderer.domElement;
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
      if (drag.button === 2 || drag.button === 1 || drag.shift) {
        const s = this.orbit.dist / 900;
        const right = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 0);
        const up = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 1);
        this.orbit.target.addScaledVector(right, -dx * s).addScaledVector(up, dy * s);
      } else {
        this.orbit.theta -= dx * 0.01;
        this.orbit.phi -= dy * 0.01;
      }
      this.updateCamera();
    });
    el.addEventListener('pointerup', (e) => {
      if (drag && !drag.moved && drag.button === 0) this.pick(e);
      drag = null;
    });
    el.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.orbit.dist = Math.max(150, Math.min(5000, this.orbit.dist * (e.deltaY > 0 ? 1.1 : 0.9)));
      this.updateCamera();
    }, { passive: false });
  }

  pick(e) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const mouse = new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(mouse, this.camera);
    const hits = ray.intersectObjects(this.robotGroup.children, true);
    const hit = hits.find((h) => h.object.userData.joint !== undefined);
    this.onPick(hit ? hit.object.userData.joint : -1);
  }

  /** Builds the robot's parts. @param {any} robot as sent by the main process */
  setRobot(robot) {
    this.robotGroup.clear();
    this.nodes = [];
    this.robot = robot;
    if (!robot) return;
    const geometries = new Map();
    const meshGeometry = (index) => {
      if (!geometries.has(index)) {
        geometries.set(index, (robot.meshes[index] || []).map((s) => {
          const g = new THREE.BufferGeometry();
          g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(s.positions), 3));
          g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(s.normals), 3));
          return { geometry: g, color: s.color };
        }));
      }
      return geometries.get(index);
    };
    let governing = -1;
    for (const p of robot.parts) {
      if (p.reset) governing = -1;
      if (p.joint >= 0) governing = p.joint;
      const object = new THREE.Object3D();
      object.matrixAutoUpdate = false;
      const meshes = [];
      const material = (color) => new THREE.MeshStandardMaterial({ color, roughness: 0.6, metalness: 0.05 });
      if (p.model >= 4096) {
        for (const s of meshGeometry(p.model - 4096)) {
          const c = s.color && (s.color[0] + s.color[1] + s.color[2] > 0.02)
            ? new THREE.Color(s.color[0], s.color[1], s.color[2]) : argbColor(p.color);
          meshes.push(new THREE.Mesh(s.geometry, material(c)));
        }
      } else if (robot.family === 'kit' && p.model !== GHOST) {
        let g;
        if (p.model === 1) g = new THREE.CylinderGeometry(p.size[0], p.size[0], p.size[1], 24);
        else if (p.model === 2) g = new THREE.SphereGeometry(p.size[0], 24, 16);
        else g = new THREE.BoxGeometry(p.size[0], p.size[1], p.size[2]);
        meshes.push(new THREE.Mesh(g, material(argbColor(p.color))));
      }
      // DR-SIM's own primitives are joint markers and helper axes; we leave them out.
      for (const m of meshes) {
        m.userData.joint = governing;
        object.add(m);
      }
      this.robotGroup.add(object);
      this.nodes.push({ object, joint: governing, meshes });
    }
  }

  /** @param {number[]} raw positions indexed by motor ID */
  setPose(raw) {
    const robot = this.robot;
    if (!robot) return;
    this.lastPose = raw.slice();
    const mats = solve(robot.parts, (j) => (robot.motors[j] && raw[j] !== undefined ? rawToDeg(robot.motors[j], raw[j]) : 0));
    mats.forEach((m, i) => {
      this.nodes[i].object.matrix.fromArray(Array.from(m));
      this.nodes[i].object.matrixWorldNeedsUpdate = true;
    });
  }

  /** Puts the floor under the feet and the camera on the robot. Call once after setRobot + setPose. */
  frame(poses = []) {
    this.robotGroup.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(this.robotGroup);
    if (box.isEmpty()) return;
    // Also fit every given pose (e.g. a demo motion), then put the current pose back.
    if (poses.length) {
      const current = this.lastPose;
      for (const p of poses) {
        this.setPose(p);
        this.robotGroup.updateMatrixWorld(true);
        box.union(new THREE.Box3().setFromObject(this.robotGroup));
      }
      if (current) this.setPose(current);
      this.robotGroup.updateMatrixWorld(true);
    }
    const floor = this.robot.floor ?? box.min.y;
    this.grid.position.y = floor;
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    this.orbit.target.copy(center);
    this.orbit.dist = Math.max(size.x, size.y, size.z) * 2.6;
    this.orbit.theta = 0.45;
    this.orbit.phi = 1.25;
    this.updateCamera();
  }

  /** @param {number} joint */
  highlight(joint) {
    this.selected = joint;
    for (const n of this.nodes) {
      for (const m of n.meshes) m.material.emissive?.setHex(joint >= 0 && n.joint === joint ? 0x2f4fbf : 0x000000);
    }
  }

  /**
   * Assembly view for kits: show only some links and glow the newly added ones.
   * @param {Set<string> | null} show null shows everything
   * @param {Set<string>} [glow]
   */
  showLinks(show, glow = new Set()) {
    const links = this.robot?.partLinks;
    if (!links) return;
    this.nodes.forEach((n, i) => {
      n.object.visible = !show || show.has(links[i]);
      for (const m of n.meshes) {
        m.material.emissive?.setHex(glow.has(links[i]) ? 0x1d5fe0 : 0x000000);
        m.material.emissiveIntensity = glow.has(links[i]) ? 0.45 : 1;
      }
    });
  }
}
