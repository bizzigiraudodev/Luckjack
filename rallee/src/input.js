// Entrada: teclado, botones táctiles y gamepad, con suavizado de dirección.
export class Input {
  constructor() {
    this.keys = new Set();
    this.touch = { left: 0, right: 0, gas: 0, brake: 0, hand: 0 };
    this.steer = 0; this.throttle = 0; this.brake = 0; this.handbrake = 0;
    this.handlers = {};
    this.usingGamepad = false;
    this.steerSpeed = 3.6; // velocidad de giro del volante con teclado/táctil (1/s)

    const block = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space']);
    window.addEventListener('keydown', (e) => {
      if (block.has(e.code)) e.preventDefault();
      if (!e.repeat) {
        if (e.code === 'KeyR') this._emit('reset');
        if (e.code === 'KeyC') this._emit('camera');
        if (e.code === 'KeyM') this._emit('mute');
        if (e.code === 'Escape' || e.code === 'KeyP') this._emit('pause');
        if (e.code === 'KeyE' || e.code === 'ShiftLeft' || e.code === 'ShiftRight') this._emit('shiftUp');
        if (e.code === 'KeyQ' || e.code === 'ControlLeft' || e.code === 'ControlRight') this._emit('shiftDown');
        if (e.code === 'KeyN') this._emit('repeatNote');
      }
      this.keys.add(e.code);
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => { this.keys.clear(); for (const k in this.touch) this.touch[k] = 0; });
    this._padPrev = [];
  }

  on(name, fn) { this.handlers[name] = fn; }
  _emit(name) { this.handlers[name]?.(); }

  bindTouch(el, name) {
    const set = (v) => (e) => { e.preventDefault(); this.touch[name] = v; el.classList.toggle('on', !!v); };
    el.addEventListener('pointerdown', (e) => { el.setPointerCapture?.(e.pointerId); set(1)(e); });
    el.addEventListener('pointerup', set(0));
    el.addEventListener('pointercancel', set(0));
    el.addEventListener('lostpointercapture', set(0));
    el.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  /** Zona de dirección: deslizar el dedo entre ◀ y ▶ sin levantarlo. */
  bindSteerPad(pad, leftEl, rightEl) {
    let id = null;
    const apply = (e) => {
      const r = pad.getBoundingClientRect();
      const right = e.clientX > r.left + r.width / 2;
      this.touch.left = right ? 0 : 1; this.touch.right = right ? 1 : 0;
      leftEl.classList.toggle('on', !right); rightEl.classList.toggle('on', right);
    };
    const release = (e) => {
      if (e.pointerId !== id) return;
      id = null; this.touch.left = this.touch.right = 0;
      leftEl.classList.remove('on'); rightEl.classList.remove('on');
    };
    pad.addEventListener('pointerdown', (e) => { e.preventDefault(); id = e.pointerId; pad.setPointerCapture?.(e.pointerId); apply(e); });
    pad.addEventListener('pointermove', (e) => { if (e.pointerId === id) { e.preventDefault(); apply(e); } });
    pad.addEventListener('pointerup', release);
    pad.addEventListener('pointercancel', release);
    pad.addEventListener('lostpointercapture', release);
    pad.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  bindTap(el, event) {
    el.addEventListener('pointerdown', (e) => { e.preventDefault(); this._emit(event); });
  }

  update(dt) {
    const k = this.keys, t = this.touch;
    const left = k.has('ArrowLeft') || k.has('KeyA') || t.left;
    const right = k.has('ArrowRight') || k.has('KeyD') || t.right;
    let target = (right ? 1 : 0) - (left ? 1 : 0);
    let thr = k.has('ArrowUp') || k.has('KeyW') || t.gas ? 1 : 0;
    let brk = k.has('ArrowDown') || k.has('KeyS') || t.brake ? 1 : 0;
    let hb = k.has('Space') || t.hand ? 1 : 0;

    // gamepad (analógico)
    let analog = false;
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    for (const gp of pads) {
      if (!gp) continue;
      const ax = gp.axes[0] || 0;
      const rt = gp.buttons[7]?.value || 0, lt = gp.buttons[6]?.value || 0;
      if (Math.abs(ax) > 0.12 || rt > 0.05 || lt > 0.05 || gp.buttons[0]?.pressed) this.usingGamepad = true;
      if (Math.abs(ax) > 0.12) { target = Math.sign(ax) * ((Math.abs(ax) - 0.12) / 0.88) ** 1.4; analog = true; }
      thr = Math.max(thr, rt); brk = Math.max(brk, lt);
      if (gp.buttons[0]?.pressed || gp.buttons[1]?.pressed) hb = 1;
      const pressed = (i) => gp.buttons[i]?.pressed && !this._padPrev[i];
      if (pressed(3)) this._emit('reset');
      if (pressed(2)) this._emit('camera');
      if (pressed(9)) this._emit('pause');
      if (pressed(5)) this._emit('shiftUp');
      if (pressed(4)) this._emit('shiftDown');
      this._padPrev = gp.buttons.map((b) => b.pressed);
      break;
    }

    if (analog) this.steer = target;
    else {
      // rampa: más rápido al volver al centro, como un volante
      const rate = (target === 0 || Math.sign(target) !== Math.sign(this.steer) ? 1.9 : 1) * this.steerSpeed;
      const d = target - this.steer;
      this.steer += Math.sign(d) * Math.min(Math.abs(d), rate * dt);
    }
    this.throttle = thr; this.brake = brk; this.handbrake = hb;
  }
}
