// 3D view of the Studio's robots (built-in kits and DR-SIM files). Camera and lights are in stage3d.js.
import * as THREE from '../../../node_modules/three/build/three.module.js';
import { Stage3D } from './stage3d.js';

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

export class Viewer extends Stage3D {
  /** @param {HTMLElement} host */
  constructor(host) {
    super(host);
    /** @type {{ object: THREE.Object3D, joint: number, meshes: THREE.Mesh[] }[]} */
    this.nodes = [];
    this.robot = null;
    this.selected = -1;
    this.onPick = (joint) => {};
  }

  pick(e) {
    this.onPick(this.hit(e, (o) => o.userData.joint !== undefined)?.userData.joint ?? -1);
  }

  /** Builds the robot's parts. @param {any} robot as sent by the main process */
  setRobot(robot) {
    this.empty(this.robotGroup);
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
        m.castShadow = m.receiveShadow = true;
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
    this.invalidate();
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
    this.frameBox(box, { floor: this.robot.floor ?? undefined });
  }

  /** @param {number} joint */
  highlight(joint) {
    this.selected = joint;
    for (const n of this.nodes) {
      for (const m of n.meshes) m.material.emissive?.setHex(joint >= 0 && n.joint === joint ? 0x007a68 : 0x000000);
    }
    this.invalidate();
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
        m.material.emissive?.setHex(glow.has(links[i]) ? 0x009d85 : 0x000000);
        m.material.emissiveIntensity = glow.has(links[i]) ? 0.45 : 1;
      }
    });
    this.invalidate();
  }
}
