// Auto de rally: cuerpo rígido + 4 ruedas con suspensión por rayo y modelo de neumático simcade.
// Ejes locales del auto: +Z adelante, +Y arriba, -X derecha.
import * as THREE from 'three';
import { inked, toon, addOutline } from './toon.js';
import { SURFACES } from './world.js';

const G = 9.81;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

// temporales reutilizados (evita basura en el loop)
const _up = new THREE.Vector3(), _fwd = new THREE.Vector3(), _right = new THREE.Vector3();
const _a = new THREE.Vector3(), _r = new THREE.Vector3(), _v = new THREE.Vector3(), _f = new THREE.Vector3();
const _n = new THREE.Vector3(), _wf = new THREE.Vector3(), _ws = new THREE.Vector3(), _t = new THREE.Vector3();
const _qi = new THREE.Quaternion(), _dq = new THREE.Quaternion();
const _s = {};

export const CAR_DEFAULTS = {
  mass: 1280,
  inertia: [1650, 1500, 480], // pitch(X), yaw(Y), roll(Z) — locales
  wheelRadius: 0.34,
  restLength: 0.32,
  springK: 36000,
  damperC: 3300,
  antiRollFront: 9000,
  antiRollRear: 6500,
  wheelInertia: 1.5,
  gears: [3.1, 2.15, 1.62, 1.28, 1.05, 0.88],
  reverseRatio: 3.2,
  finalDrive: 4.3,
  frontSplit: 0.38, // tracción integral 38/62 (rota con el acelerador)
  lsdFront: 16, lsdRear: 22, lsdCenter: 20, // bloqueo de diferenciales (1/s)
  abs: true,
  assist: 0.6, // control de estabilidad (0 = nada)
  brakeTotal: 3900,
  brakeBias: 0.6, // reparto adelante
  handbrake: 4600,
  dragC: 0.62,
  maxSteerLow: 0.6,
  maxSteerHigh: 0.17,
  countersteer: 0.8, // contravolante asistido: alinea las ruedas con la dirección de deslizamiento
  tcs: false,
  grip: 1, // multiplicador de agarre general
  rearGrip: 1, // agarre del eje trasero relativo al delantero
  power: 1.05,
  anchorY: 0, // + = centro de gravedad más bajo respecto de las ruedas
};

export class Car {
  constructor(scene, opts = {}) {
    this.p = { ...CAR_DEFAULTS, ...opts };
    const p = this.p;
    this.mass = p.mass;
    this.invI = new THREE.Vector3(1 / p.inertia[0], 1 / p.inertia[1], 1 / p.inertia[2]);
    this.pos = new THREE.Vector3();
    this.vel = new THREE.Vector3();
    this.q = new THREE.Quaternion();
    this.ang = new THREE.Vector3();

    const mk = (x, z, front) => ({
      anchor: new THREE.Vector3(x, 0, z), front, left: x > 0,
      comp: 0, prevComp: 0, w: 0, spin: 0, contact: false, load: 0,
      slipLong: 0, slipLat: 0, slipVel: 0, surf: 1, contactPoint: new THREE.Vector3(),
    });
    this.wheels = [mk(0.82, 1.27, true), mk(-0.82, 1.27, true), mk(0.82, -1.2, false), mk(-0.82, -1.2, false)];

    this.steer = 0;
    this.manual = false;
    this.gear = 1;
    this.rpm = 900;
    this.shiftTimer = 0;
    this.reverseHold = 0;
    this.throttle = 0;
    this.brake = 0;
    this.handbrake = 0;
    this.speed = 0;
    this.fwdSpeed = 0;
    this.grounded = 0;
    this.impact = 0; // golpe del último frame (para sonido/cámara)
    this.bodyPoints = [
      [0.86, -0.28, 2.0], [-0.86, -0.28, 2.0], [0.86, -0.28, -2.0], [-0.86, -0.28, -2.0],
      [0.7, 0.88, 0.9], [-0.7, 0.88, 0.9], [0.7, 0.88, -0.9], [-0.7, 0.88, -0.9],
      [0.9, 0.3, 0], [-0.9, 0.3, 0],
    ].map((a) => new THREE.Vector3(...a));

    this.mesh = this._buildMesh();
    scene.add(this.mesh);
  }

  reset(position, heading) {
    this.pos.copy(position);
    this.q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), heading);
    this.vel.set(0, 0, 0);
    this.ang.set(0, 0, 0);
    for (const w of this.wheels) { w.w = 0; w.comp = w.prevComp = 0.09; }
    this.gear = 1; this.rpm = 900; this.shiftTimer = 0;
    this.speed = 0; this.fwdSpeed = 0; this.steer = 0; this.limiterTime = 0; this.reverseHold = 0;
  }

  // ------------------------------------------------------------ física
  update(dt, input, world, locked = false) {
    if (!(dt > 0)) return;
    const p = this.p;
    _fwd.set(0, 0, 1).applyQuaternion(this.q);
    this.speed = this.vel.length();
    this.fwdSpeed = this.vel.dot(_fwd);

    // dirección: menos ángulo a alta velocidad (ayuda simcade)
    const maxSteer = THREE.MathUtils.lerp(p.maxSteerLow, p.maxSteerHigh, clamp(this.speed / 38, 0, 1));
    let st = input.steer * maxSteer;
    // contravolante asistido: el volante se mide respecto de hacia dónde va el auto, no hacia dónde apunta
    if (p.countersteer > 0 && this.fwdSpeed > 2) {
      _right.set(-1, 0, 0).applyQuaternion(this.q);
      const beta = Math.atan2(this.vel.dot(_right), this.fwdSpeed); // + = el auto se desliza hacia su derecha
      st += clamp(beta, -0.7, 0.7) * p.countersteer * clamp((this.fwdSpeed - 2) / 6, 0, 1);
    }
    this.steer = clamp(st, -p.maxSteerLow, p.maxSteerLow);

    // marcha atrás: mantener freno parado
    let thr = locked ? 0 : input.throttle, brk = locked ? 0 : input.brake;
    if (!this.manual && this.gear > 0 && brk > 0.5 && thr < 0.1 && this.fwdSpeed < 0.8) {
      this.reverseHold += dt;
      if (this.reverseHold > 0.25) this.gear = -1;
    } else this.reverseHold = 0;
    if (this.gear === -1 && !this.manual) {
      if (thr > 0.1 && this.fwdSpeed > -0.8) this.gear = 1;
      [thr, brk] = [brk, thr];
    }
    if (locked) { thr = 0; brk = 1; }
    this.throttle = thr; this.brake = brk; this.handbrake = locked ? 1 : input.handbrake;

    // caja automática
    this.shiftTimer = Math.max(0, this.shiftTimer - dt);
    if (!this.manual && this.gear > 0 && this.shiftTimer === 0) {
      // decide por la velocidad real (no por el patinamiento) para no "cazar" cambios
      const toRpm = (g) => (Math.abs(this.fwdSpeed) / p.wheelRadius) * p.gears[g - 1] * p.finalDrive * 60 / (2 * Math.PI);
      const cur = toRpm(this.gear);
      this.limiterTime = this.rpm > 7450 ? (this.limiterTime || 0) + dt : 0;
      if (this.gear < p.gears.length && this.grounded >= 2 && (cur > 6900 || (this.rpm > 7400 && cur > 5600) || (this.limiterTime > 0.35 && cur > 3800))) { this.gear++; this.shiftTimer = 0.2; this.limiterTime = 0; }
      else if (this.gear > 1 && toRpm(this.gear - 1) < 6200 && (cur < 3300 || (this.brake > 0.5 && cur < 4600))) { this.gear--; this.shiftTimer = 0.12; }
    }

    const steps = Math.max(1, Math.ceil(dt * 720));
    const h = dt / steps;
    this.impact = 0;
    for (let i = 0; i < steps; i++) this._substep(h, world);
    this._treeCollisions(world);
  }

  /** Caja manual: subir / bajar. Devuelve false si el cambio no entra. */
  shiftUp() {
    if (this.shiftTimer > 0) return false;
    if (this.gear === -1) { if (this.fwdSpeed > 1.5) return false; this.gear = 1; return true; }
    if (this.gear >= this.p.gears.length) return false;
    this.gear++; this.shiftTimer = 0.16; return true;
  }
  shiftDown() {
    if (this.shiftTimer > 0) return false;
    if (this.gear === 1) { if (this.fwdSpeed > 1.5) return false; this.gear = -1; return true; }
    if (this.gear === -1) return false;
    // no dejar pasarse de vueltas al reducir
    const p = this.p;
    const rpm = (Math.abs(this.fwdSpeed) / p.wheelRadius) * p.gears[this.gear - 2] * p.finalDrive * 60 / (2 * Math.PI);
    if (rpm > 8000) return false;
    this.gear--; this.shiftTimer = 0.12; return true;
  }

  _ratio() {
    const p = this.p;
    return this.gear === -1 ? -p.reverseRatio * p.finalDrive : p.gears[this.gear - 1] * p.finalDrive;
  }

  _engineTorque(rpm) {
    const x = clamp((rpm / 1000 - 1) / 5.5, 0, 1);
    return 215 + 165 * Math.sin(x * Math.PI * 0.9);
  }

  _substep(h, world) {
    const p = this.p, m = this.mass, R = p.wheelRadius;
    const F = _f.set(0, -G * m, 0);
    const T = _t.set(0, 0, 0);
    _up.set(0, 1, 0).applyQuaternion(this.q);
    _fwd.set(0, 0, 1).applyQuaternion(this.q);

    // ---- tren motriz
    const ratio = this._ratio();
    let avgW = 0;
    for (const w of this.wheels) avgW += w.w;
    avgW /= 4;
    const wheelRpm = Math.abs(avgW * ratio) * 60 / (2 * Math.PI);
    // "embrague": a baja velocidad el motor sube libre
    let targetRpm = wheelRpm;
    if ((this.gear === 1 || this.gear === -1) && wheelRpm < 3500) {
      const b = wheelRpm / 3500;
      targetRpm = (1100 + this.throttle * 3600) * (1 - b) + wheelRpm * b;
    }
    targetRpm = Math.max(900, targetRpm);
    this.rpm += (targetRpm - this.rpm) * Math.min(1, h * 30);
    let engT = this._engineTorque(this.rpm) * this.throttle * p.power;
    if (p.tcs && this.throttle > 0) {
      // control de tracción: corta potencia si las ruedas patinan más del 15 %
      const vlong = Math.max(Math.abs(this.vel.dot(_fwd)), 3);
      const slip = (Math.abs(avgW) * R - vlong) / vlong;
      if (slip > 0.15) engT *= Math.max(0.25, 1 - (slip - 0.15) * 4);
    }
    if (this.rpm > 7600) engT = 0; // corte de inyección
    if (this.shiftTimer > 0) engT = 0;
    let totalDrive = engT * ratio * 0.88;
    if (this.throttle < 0.05) {
      // freno motor: se opone al giro de las ruedas
      totalDrive = -Math.sign(avgW) * Math.min(Math.abs(avgW) * 0.5, 1) * this.rpm * 0.014 * Math.abs(ratio);
    }
    const driveF = (totalDrive * p.frontSplit) / 2, driveR = (totalDrive * (1 - p.frontSplit)) / 2;

    // ---- pasada 1: rayos de suspensión
    let grounded = 0;
    for (const w of this.wheels) {
      w.anchor.y = p.anchorY;
      _a.copy(w.anchor).applyQuaternion(this.q).add(this.pos);
      world.sample(_a.x, _a.z, _s);
      w.surf = _s.surf;
      w.n = w.n || new THREE.Vector3();
      w.n.set(_s.nx, _s.ny, _s.nz);
      const upDotN = _up.dot(w.n);
      w.prevComp = w.comp;
      if (upDotN < 0.35) { w.contact = false; w.comp = 0; continue; }
      const dist = ((_a.y - _s.h) * _s.ny) / upDotN;
      const comp = p.restLength + R - dist;
      if (comp <= 0) { w.contact = false; w.comp = 0; continue; }
      w.contact = true; grounded++;
      w.comp = Math.min(comp, p.restLength);
      w.over = Math.max(0, comp - p.restLength);
      w.contactPoint.copy(_a).addScaledVector(_up, -dist);
    }
    this.grounded = grounded;
    const arbF = (this.wheels[0].comp - this.wheels[1].comp) * p.antiRollFront;
    const arbR = (this.wheels[2].comp - this.wheels[3].comp) * p.antiRollRear;

    // ---- pasada 2: fuerzas
    for (let i = 0; i < 4; i++) {
      const w = this.wheels[i];
      const drive = w.front ? driveF : driveR;
      const brakeAxle = w.front ? p.brakeTotal * p.brakeBias / 2 : p.brakeTotal * (1 - p.brakeBias) / 2;
      let brakeT = brakeAxle * this.brake;
      if (!w.front) brakeT += p.handbrake * this.handbrake;

      if (!w.contact) {
        w.w += (drive / p.wheelInertia) * h;
        w.w *= 1 - 0.4 * h;
        this._applyBrake(w, brakeT, h);
        w.load = 0; w.slipVel = 0;
        continue;
      }
      const arb = i === 0 ? arbF : i === 1 ? -arbF : i === 2 ? arbR : -arbR;
      const compVel = (w.comp - w.prevComp) / h;
      let Fs = p.springK * w.comp + p.damperC * compVel + arb;
      if (w.over > 0) Fs += w.over * 260000 + Math.max(0, compVel) * 8000; // tope de suspensión
      Fs = Math.max(0, Fs);
      w.load = Fs;

      _r.copy(w.contactPoint).sub(this.pos);
      _v.copy(this.ang).cross(_r).add(this.vel);
      _n.copy(w.n);

      // dirección de la rueda proyectada al suelo
      const st = w.front ? this.steer : 0;
      _wf.set(-Math.sin(st), 0, Math.cos(st)).applyQuaternion(this.q);
      _wf.addScaledVector(_n, -_wf.dot(_n)).normalize();
      _ws.copy(_wf).cross(_n); // derecha
      const vL = _v.dot(_wf), vS = _v.dot(_ws);

      const S = SURFACES[w.surf];
      const denom = Math.max(Math.abs(vL), 5);
      const sr = (w.w * R - vL) / denom;
      const sa = Math.atan2(vS, denom);
      const sx = sr / S.peakSlip, sy = sa / S.peakAngle;
      const sMag = Math.hypot(sx, sy);
      let f = 0;
      if (sMag > 1e-5) {
        f = sMag <= 1 ? sMag * (2 - sMag) : Math.max(S.slide, 1 - (sMag - 1) * S.fall);
      }
      const Fmax = S.mu * Fs * p.grip * (w.front ? 1 : p.rearGrip);
      let Fx = 0, Fy = 0;
      if (sMag > 1e-5) {
        Fx = (Fmax * f * sx) / sMag;
        Fy = (-Fmax * f * sy) / sMag;
      }
      // resistencia a la rodadura
      Fx -= Math.sign(vL) * Math.min(Math.abs(vL) * 4, 1) * S.roll * (Fs / 3000);

      w.slipLong = sr; w.slipLat = sa;
      w.slipVel = Math.hypot(w.w * R - vL, vS);

      // fuerza total en el contacto
      _a.copy(_wf).multiplyScalar(Fx).addScaledVector(_ws, Fy).addScaledVector(_up, Fs);
      F.add(_a);
      T.add(_r.cross(_a));

      // dinámica de la rueda
      w.w += ((drive - Fx * R) / p.wheelInertia) * h;
      const pedal = brakeAxle * this.brake;
      if (p.abs && pedal > 0 && !(this.handbrake > 0 && !w.front) && Math.abs(vL) > 2) {
        // no dejar que la rueda gire más lento que el pico de agarre
        const minW = (vL * (1 - S.peakSlip * 1.1)) / R;
        const before = w.w;
        this._applyBrake(w, brakeT, h);
        if (vL > 0 && w.w < minW && before >= minW) w.w = minW;
        else if (vL > 0 && w.w < minW) w.w = Math.max(w.w, Math.min(before, minW));
        if (vL < 0 && w.w > minW && before <= minW) w.w = minW;
      } else {
        this._applyBrake(w, brakeT, h);
      }
    }

    // diferenciales autoblocantes: acoplan velocidades de rueda (implícito, estable)
    const W = this.wheels;
    const couple = (a, b, k) => {
      const d = (a.w - b.w) * Math.min(0.5, k * h);
      a.w -= d; b.w += d;
    };
    couple(W[0], W[1], p.lsdFront);
    couple(W[2], W[3], p.lsdRear);
    const fAvg = (W[0].w + W[1].w) / 2, rAvg = (W[2].w + W[3].w) / 2;
    // freno de mano hidráulico de rally: desacopla el diferencial central para que bloquee solo atrás
    const dc = this.handbrake > 0.1 ? 0 : (fAvg - rAvg) * Math.min(0.5, p.lsdCenter * h);
    W[0].w -= dc; W[1].w -= dc; W[2].w += dc; W[3].w += dc;

    // ayuda de estabilidad (simcade): deja derrapar, pero evita el trompo
    const sp = this.vel.length();
    if (grounded >= 2 && sp > 4 && p.assist > 0) {
      const vl = this.vel.dot(_fwd);
      _right.set(-1, 0, 0).applyQuaternion(this.q);
      const vs = this.vel.dot(_right);
      const beta = Math.atan2(vs, Math.abs(vl)); // ángulo de deriva de la carrocería
      const yawRate = this.ang.dot(_up);
      const fade = Math.min(1, (sp - 4) / 8);
      // amortiguación de guiñada leve
      // solo actúa cuando la deriva ya es grande y sigue creciendo: no frena la entrada en derrape
      const growing = Math.sign(yawRate) === -Math.sign(beta) ? 1 : 0;
      let ty = -yawRate * 900 * p.assist * fade * growing * clamp((Math.abs(beta) - 0.3) / 0.3, 0, 1);
      // si la deriva pasa ~32° gira la trompa hacia donde va el auto
      const over = Math.abs(beta) - 0.55;
      if (over > 0 && vl > 0) ty -= Math.sign(beta) * over * 16000 * p.assist * fade; // deriva a la derecha → girar a la derecha (guiñada negativa)
      T.addScaledVector(_up, ty);
    }

    // aerodinámica
    F.addScaledVector(this.vel, -p.dragC * sp);
    // apoyo aerodinámico leve
    F.addScaledVector(_up, -0.9 * sp * sp * (grounded > 0 ? 1 : 0));

    // ---- colisión de la carrocería con el suelo
    for (const bp of this.bodyPoints) {
      _a.copy(bp).applyQuaternion(this.q).add(this.pos);
      world.sample(_a.x, _a.z, _s);
      const depth = (_s.h - _a.y) * _s.ny;
      if (depth <= 0) continue;
      _n.set(_s.nx, _s.ny, _s.nz);
      _r.copy(_a).sub(this.pos);
      _v.copy(this.ang).cross(_r).add(this.vel);
      const vn = _v.dot(_n);
      const Fn = Math.max(0, depth * 300000 - vn * 14000);
      _v.addScaledVector(_n, -vn); // velocidad tangencial
      const vt = _v.length();
      _a.copy(_n).multiplyScalar(Fn);
      if (vt > 1e-3) _a.addScaledVector(_v, -Math.min((0.55 * Fn) / vt, m * 6));
      F.add(_a);
      T.add(_r.cross(_a));
      if (-vn > 3) this.impact = Math.max(this.impact, -vn);
    }

    // ---- integración
    this.vel.addScaledVector(F, h / m);
    this.pos.addScaledVector(this.vel, h);
    _qi.copy(this.q).invert();
    T.applyQuaternion(_qi);
    const angL = _a.copy(this.ang).applyQuaternion(_qi);
    angL.x += T.x * this.invI.x * h;
    angL.y += T.y * this.invI.y * h;
    angL.z += T.z * this.invI.z * h;
    this.ang.copy(angL).applyQuaternion(this.q);
    if (grounded === 0) this.ang.multiplyScalar(1 - 0.35 * h); // control en el aire
    else this.ang.multiplyScalar(1 - 0.08 * h);
    const a = this.ang;
    _dq.set(a.x * h * 0.5, a.y * h * 0.5, a.z * h * 0.5, 0).multiply(this.q);
    this.q.x += _dq.x; this.q.y += _dq.y; this.q.z += _dq.z; this.q.w += _dq.w;
    this.q.normalize();
  }

  _applyBrake(w, bt, h) {
    if (bt <= 0) return;
    const dw = (bt / this.p.wheelInertia) * h;
    if (Math.abs(w.w) <= dw) w.w = 0;
    else w.w -= Math.sign(w.w) * dw;
  }

  _treeCollisions(world) {
    const trees = world.treesNear(this.pos.x, this.pos.z);
    for (const t of trees) {
      const dx = this.pos.x - t.x, dz = this.pos.z - t.z;
      const minD = 1.7 + t.r;
      const d2 = dx * dx + dz * dz;
      if (d2 > minD * minD || d2 < 1e-6) continue;
      const d = Math.sqrt(d2), nx = dx / d, nz = dz / d;
      this.pos.x += nx * (minD - d);
      this.pos.z += nz * (minD - d);
      const vn = this.vel.x * nx + this.vel.z * nz;
      if (vn < 0) {
        this.vel.x -= nx * vn * 1.3;
        this.vel.z -= nz * vn * 1.3;
        this.vel.multiplyScalar(0.7);
        this.ang.y += (Math.random() - 0.5) * Math.min(3, -vn * 0.3);
        this.impact = Math.max(this.impact, -vn);
      }
    }
  }

  /** ¿Está volcado? */
  isFlipped() {
    _up.set(0, 1, 0).applyQuaternion(this.q);
    return _up.y < 0.25;
  }

  get forward() { return new THREE.Vector3(0, 0, 1).applyQuaternion(this.q); }

  // ------------------------------------------------------------ visual
  _buildMesh() {
    const g = new THREE.Group();
    const body = new THREE.Group();
    g.add(body);
    const ORANGE = 0xff7a1a, WHITE = 0xfff8ec, DARK = 0x2a2633, GLASS = 0x2d3a55;

    // carrocería baja, estilo hatch de rally caricaturizado
    const lower = inked(new THREE.BoxGeometry(1.64, 0.5, 3.9), ORANGE, 0.035);
    lower.position.set(0, 0.0, 0.02);
    body.add(lower);
    const hood = inked(new THREE.BoxGeometry(1.56, 0.16, 1.25), ORANGE, 0.03);
    hood.position.set(0, 0.3, 1.25); hood.rotation.x = 0.07;
    body.add(hood);
    const cabin = inked(new THREE.BoxGeometry(1.44, 0.6, 1.95), WHITE, 0.035);
    cabin.position.set(0, 0.53, -0.35);
    body.add(cabin);
    // vidrios
    const ws = inked(new THREE.BoxGeometry(1.3, 0.5, 0.08), GLASS, 0.02, { castShadow: false });
    ws.position.set(0, 0.55, 0.64); ws.rotation.x = -0.45;
    body.add(ws);
    for (const sx of [-1, 1]) {
      const side = inked(new THREE.BoxGeometry(0.06, 0.36, 1.45), GLASS, 0.015, { castShadow: false });
      side.position.set(sx * 0.73, 0.6, -0.3);
      body.add(side);
    }
    const rw = inked(new THREE.BoxGeometry(1.25, 0.4, 0.06), GLASS, 0.015, { castShadow: false });
    rw.position.set(0, 0.6, -1.33);
    body.add(rw);
    // guardabarros ensanchados
    for (const sx of [-1, 1]) for (const z of [1.27, -1.2]) {
      const fl = inked(new THREE.BoxGeometry(0.22, 0.32, 1.05), ORANGE, 0.03);
      fl.position.set(sx * 0.86, 0.12, z);
      body.add(fl);
    }
    // franja y número
    const stripe = inked(new THREE.BoxGeometry(0.42, 0.02, 3.4), WHITE, 0, { castShadow: false });
    stripe.position.set(0, 0.39, 0.6);
    body.add(stripe);
    const c = document.createElement('canvas'); c.width = 128; c.height = 128;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff8ec'; ctx.beginPath(); ctx.arc(64, 64, 60, 0, Math.PI * 2); ctx.fill();
    ctx.lineWidth = 8; ctx.strokeStyle = '#1b1724'; ctx.stroke();
    ctx.fillStyle = '#1b1724'; ctx.font = 'italic 900 70px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('7', 64, 68);
    const numTex = new THREE.CanvasTexture(c); numTex.colorSpace = THREE.SRGBColorSpace;
    for (const sx of [-1, 1]) {
      const num = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 0.5), new THREE.MeshBasicMaterial({ map: numTex, transparent: true }));
      num.position.set(sx * 0.825, 0.02, -0.1);
      num.rotation.y = sx * Math.PI / 2;
      body.add(num);
    }
    // alerón
    const wing = inked(new THREE.BoxGeometry(1.5, 0.07, 0.42), DARK, 0.03);
    wing.position.set(0, 0.98, -1.35);
    body.add(wing);
    for (const sx of [-0.5, 0.5]) {
      const st = inked(new THREE.BoxGeometry(0.07, 0.2, 0.18), DARK, 0.02);
      st.position.set(sx, 0.86, -1.32);
      body.add(st);
    }
    // faros auxiliares de rally
    for (const sx of [-0.45, -0.15, 0.15, 0.45]) {
      const l = inked(new THREE.CylinderGeometry(0.11, 0.11, 0.08, 10), 0xfff2a8, 0.02, { emissive: 0x665a10 });
      l.rotation.x = Math.PI / 2;
      l.position.set(sx, 0.18, 2.0);
      body.add(l);
    }
    // paragolpes
    const bump = inked(new THREE.BoxGeometry(1.7, 0.2, 0.25), DARK, 0.03);
    bump.position.set(0, -0.18, 1.95);
    body.add(bump);
    const bumpR = bump.clone(); bumpR.position.z = -1.95; body.add(bumpR);
    // barra de techo
    const roof = inked(new THREE.BoxGeometry(0.9, 0.08, 0.5), DARK, 0.02);
    roof.position.set(0, 0.87, -0.1);
    body.add(roof);

    // ruedas
    const tireGeo = new THREE.CylinderGeometry(this.p.wheelRadius, this.p.wheelRadius, 0.27, 14);
    tireGeo.rotateZ(Math.PI / 2);
    const rimGeo = new THREE.CylinderGeometry(0.2, 0.2, 0.29, 6);
    rimGeo.rotateZ(Math.PI / 2);
    this.wheelMeshes = this.wheels.map((w) => {
      const pivot = new THREE.Group();
      const spin = new THREE.Group();
      const tire = inked(tireGeo, 0x2b2730, 0.03);
      const rim = new THREE.Mesh(rimGeo, toon(0xe8e4f0));
      spin.add(tire, rim);
      pivot.add(spin);
      pivot.position.copy(w.anchor);
      g.add(pivot);
      return { pivot, spin };
    });

    // sombra de contacto falsa bajo el auto (lee bien en móviles)
    this.body = body;
    return g;
  }

  syncVisual(dt) {
    this.mesh.position.copy(this.pos);
    this.mesh.quaternion.copy(this.q);
    const p = this.p;
    for (let i = 0; i < 4; i++) {
      const w = this.wheels[i], wm = this.wheelMeshes[i];
      const comp = w.contact ? w.comp : Math.max(0, (w.vComp ?? 0) - dt * 2);
      w.vComp = comp;
      wm.pivot.position.set(w.anchor.x, w.anchor.y - p.restLength + comp, w.anchor.z);
      wm.pivot.rotation.y = w.front ? -this.steer : 0;
      w.spin += w.w * dt;
      wm.spin.rotation.x = w.spin;
    }
    // inclinación exagerada de carrocería (estética cartoon)
    const roll = clamp(((this.wheels[0].comp + this.wheels[2].comp) - (this.wheels[1].comp + this.wheels[3].comp)) * 0.6, -0.08, 0.08);
    const pitch = clamp(((this.wheels[2].comp + this.wheels[3].comp) - (this.wheels[0].comp + this.wheels[1].comp)) * 0.5, -0.06, 0.06);
    this.body.rotation.z += (roll - this.body.rotation.z) * Math.min(1, dt * 10);
    this.body.rotation.x += (-pitch - this.body.rotation.x) * Math.min(1, dt * 10);
  }
}
