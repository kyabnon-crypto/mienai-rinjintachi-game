import { PlayerMoveInput } from './Physics';

export interface InputCallbacks {
  onBreak: () => void;
  onPlace: () => void;
  onSelectSlot: (index: number) => void;
  onScrollSlot: (delta: number) => void;
  onToggleFly: () => void;
  onToggleCamera: () => void;
  onToggleMode: () => void;
  onToggleMenu: () => void;
  onTogglePhoto: () => void;
  onInteract: () => void;
  onOpenCraft: () => void;
  onEscape: () => void;
}

export class InputManager {
  public yaw = 0;
  public pitch = -0.18;
  public isPointerLocked = false;
  public isTouchDevice = false;

  private readonly keys = new Set<string>();
  private lastSpaceTime = 0;
  private isDraggingLook = false;
  private lastPointerX = 0;
  private lastPointerY = 0;

  // モバイルジョイスティック状態
  private joyForward = 0;
  private joyRight = 0;
  private mobJump = false;
  private mobDescend = false;
  private lookTouchId: number | null = null;
  private lookTouchX = 0;
  private lookTouchY = 0;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly callbacks: InputCallbacks
  ) {
    this.isTouchDevice =
      'ontouchstart' in window || navigator.maxTouchPoints > 0;
    this.bindKeyboard();
    this.bindMouse();
    this.bindMobile();
  }

  public requestPointerLock(): void {
    if (this.isTouchDevice) return;
    try {
      this.canvas.requestPointerLock();
    } catch {
      // ignore
    }
  }

  public exitPointerLock(): void {
    if (document.pointerLockElement === this.canvas) {
      document.exitPointerLock();
    }
  }

  public getMoveInput(): PlayerMoveInput {
    let forward = this.joyForward;
    let right = this.joyRight;

    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) forward += 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) forward -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) right += 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) right -= 1;

    return {
      forward: Math.max(-1, Math.min(1, forward)),
      right: Math.max(-1, Math.min(1, right)),
      jump: this.keys.has('Space') || this.mobJump,
      descend: this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') || this.mobDescend,
      sprint: this.keys.has('ControlLeft') || this.keys.has('KeyR'),
    };
  }

  public clearKeys(): void {
    this.keys.clear();
    this.joyForward = 0;
    this.joyRight = 0;
    this.mobJump = false;
    this.mobDescend = false;
  }

  private bindKeyboard(): void {
    window.addEventListener('keydown', (e) => {
      if (e.repeat && e.code === 'Space') return;

      if (e.code === 'Space') {
        const now = performance.now();
        if (now - this.lastSpaceTime < 300) {
          this.callbacks.onToggleFly();
          this.lastSpaceTime = 0;
        } else {
          this.lastSpaceTime = now;
        }
      }

      if (e.code === 'KeyV') {
        this.callbacks.onToggleCamera();
        return;
      }
      if (e.code === 'KeyM') {
        this.callbacks.onToggleMode();
        return;
      }
      if (e.code === 'KeyE' || e.code === 'Tab') {
        e.preventDefault();
        this.callbacks.onToggleMenu();
        return;
      }
      if (e.code === 'KeyP') {
        this.callbacks.onTogglePhoto();
        return;
      }
      if (e.code === 'KeyL') {
        if (this.isPointerLocked) this.exitPointerLock();
        else this.requestPointerLock();
        return;
      }
      if (e.code === 'Escape') {
        this.callbacks.onEscape();
        return;
      }
      if (e.code === 'KeyF') {
        this.callbacks.onInteract();
        return;
      }
      if (e.code === 'KeyC') {
        this.callbacks.onOpenCraft();
        return;
      }
      if (e.code.startsWith('Digit')) {
        const n = Number(e.code.replace('Digit', ''));
        if (n >= 1 && n <= 9) {
          this.callbacks.onSelectSlot(n - 1);
        }
      }

      this.keys.add(e.code);
    });

    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
    });

    window.addEventListener('blur', () => this.clearKeys());
  }

  private bindMouse(): void {
    document.addEventListener('pointerlockchange', () => {
      this.isPointerLocked = document.pointerLockElement === this.canvas;
      if (!this.isPointerLocked) {
        this.isDraggingLook = false;
      }
    });

    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());

    let downX = 0;
    let downY = 0;
    let dragged = false;

    this.canvas.addEventListener('mousedown', (e) => {
      if (this.isTouchDevice) return;

      if (this.isPointerLocked) {
        if (e.button === 0) this.callbacks.onBreak();
        else if (e.button === 2) this.callbacks.onPlace();
      } else {
        // カーソル自由方式：左ドラッグで視点回転、短い左クリックで掘る、右クリックで置く
        if (e.button === 0) {
          this.isDraggingLook = true;
          this.lastPointerX = e.clientX;
          this.lastPointerY = e.clientY;
          downX = e.clientX;
          downY = e.clientY;
          dragged = false;
        } else if (e.button === 2) {
          this.callbacks.onPlace();
        }
      }
    });

    window.addEventListener('mouseup', (e) => {
      if (this.isDraggingLook && !this.isPointerLocked && e.button === 0) {
        if (!dragged) {
          this.callbacks.onBreak();
        }
      }
      this.isDraggingLook = false;
    });

    window.addEventListener('mousemove', (e) => {
      const sens = 0.0024;
      if (this.isPointerLocked) {
        this.yaw -= e.movementX * sens;
        this.pitch = Math.max(
          -Math.PI * 0.46,
          Math.min(Math.PI * 0.46, this.pitch - e.movementY * sens)
        );
      } else if (this.isDraggingLook) {
        const dx = e.clientX - this.lastPointerX;
        const dy = e.clientY - this.lastPointerY;
        this.lastPointerX = e.clientX;
        this.lastPointerY = e.clientY;
        if (Math.hypot(e.clientX - downX, e.clientY - downY) > 5) {
          dragged = true;
        }
        this.yaw -= dx * sens * 1.5;
        this.pitch = Math.max(
          -Math.PI * 0.46,
          Math.min(Math.PI * 0.46, this.pitch - dy * sens * 1.5)
        );
      }
    });

    window.addEventListener(
      'wheel',
      (e) => {
        if (Math.abs(e.deltaY) > 2) {
          this.callbacks.onScrollSlot(e.deltaY > 0 ? 1 : -1);
        }
      },
      { passive: true }
    );
  }

  private bindMobile(): void {
    const mobileRoot = document.getElementById('mobile-controls');
    if (this.isTouchDevice && mobileRoot) {
      mobileRoot.classList.remove('hidden');
    }

    // 仮想ジョイスティック
    const joyZone = document.getElementById('joystick-zone');
    const joyKnob = document.getElementById('joystick-knob');
    if (joyZone && joyKnob) {
      let joyTouchId: number | null = null;
      let centerX = 0;
      let centerY = 0;
      const maxR = 42;

      joyZone.addEventListener('touchstart', (e) => {
        e.preventDefault();
        const t = e.changedTouches[0];
        joyTouchId = t.identifier;
        const rect = joyZone.getBoundingClientRect();
        centerX = rect.left + rect.width / 2;
        centerY = rect.top + rect.height / 2;
      });

      joyZone.addEventListener('touchmove', (e) => {
        e.preventDefault();
        for (const t of Array.from(e.changedTouches)) {
          if (t.identifier !== joyTouchId) continue;
          const dx = t.clientX - centerX;
          const dy = t.clientY - centerY;
          const dist = Math.hypot(dx, dy);
          const clamped = Math.min(maxR, dist);
          const angle = Math.atan2(dy, dx);
          const kx = Math.cos(angle) * clamped;
          const ky = Math.sin(angle) * clamped;
          joyKnob.style.transform = `translate(${kx}px, ${ky}px)`;
          this.joyRight = kx / maxR;
          this.joyForward = -ky / maxR;
        }
      });

      const endJoy = (e: TouchEvent) => {
        for (const t of Array.from(e.changedTouches)) {
          if (t.identifier !== joyTouchId) continue;
          joyTouchId = null;
          joyKnob.style.transform = 'translate(0px, 0px)';
          this.joyForward = 0;
          this.joyRight = 0;
        }
      };
      joyZone.addEventListener('touchend', endJoy);
      joyZone.addEventListener('touchcancel', endJoy);
    }

    // 画面ドラッグで視点回転
    this.canvas.addEventListener(
      'touchstart',
      (e) => {
        if (this.lookTouchId !== null) return;
        const t = e.changedTouches[0];
        this.lookTouchId = t.identifier;
        this.lookTouchX = t.clientX;
        this.lookTouchY = t.clientY;
      },
      { passive: true }
    );

    this.canvas.addEventListener(
      'touchmove',
      (e) => {
        for (const t of Array.from(e.changedTouches)) {
          if (t.identifier !== this.lookTouchId) continue;
          const dx = t.clientX - this.lookTouchX;
          const dy = t.clientY - this.lookTouchY;
          this.lookTouchX = t.clientX;
          this.lookTouchY = t.clientY;
          this.yaw -= dx * 0.0055;
          this.pitch = Math.max(
            -Math.PI * 0.45,
            Math.min(Math.PI * 0.45, this.pitch - dy * 0.0055)
          );
        }
      },
      { passive: true }
    );

    const endLook = (e: TouchEvent) => {
      for (const t of Array.from(e.changedTouches)) {
        if (t.identifier === this.lookTouchId) {
          this.lookTouchId = null;
        }
      }
    };
    this.canvas.addEventListener('touchend', endLook, { passive: true });
    this.canvas.addEventListener('touchcancel', endLook, { passive: true });

    // アクションボタン（跳ぶ/上昇・下降の長押し対応）
    const btnJump = document.getElementById('mob-btn-jump');
    if (btnJump) {
      const startJump = (e: Event) => {
        e.preventDefault();
        this.mobJump = true;
      };
      const stopJump = () => {
        this.mobJump = false;
      };
      btnJump.addEventListener('touchstart', startJump, { passive: false });
      btnJump.addEventListener('touchend', stopJump);
      btnJump.addEventListener('touchcancel', stopJump);
      btnJump.addEventListener('pointerdown', startJump);
      btnJump.addEventListener('pointerup', stopJump);
      btnJump.addEventListener('pointerleave', stopJump);
    }

    const btnDescend = document.getElementById('mob-btn-descend');
    if (btnDescend) {
      const startDesc = (e: Event) => {
        e.preventDefault();
        this.mobDescend = true;
      };
      const stopDesc = () => {
        this.mobDescend = false;
      };
      btnDescend.addEventListener('touchstart', startDesc, { passive: false });
      btnDescend.addEventListener('touchend', stopDesc);
      btnDescend.addEventListener('touchcancel', stopDesc);
      btnDescend.addEventListener('pointerdown', startDesc);
      btnDescend.addEventListener('pointerup', stopDesc);
      btnDescend.addEventListener('pointerleave', stopDesc);
    }

    const btnFly = document.getElementById('mob-btn-fly');
    btnFly?.addEventListener('click', () => this.callbacks.onToggleFly());

    const btnBreak = document.getElementById('mob-btn-break');
    btnBreak?.addEventListener('click', () => this.callbacks.onBreak());

    const btnPlace = document.getElementById('mob-btn-place');
    btnPlace?.addEventListener('click', () => this.callbacks.onPlace());
  }
}
