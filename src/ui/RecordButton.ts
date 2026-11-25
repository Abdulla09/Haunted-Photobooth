import { captureStep, IDLE, type CaptureEffect, type CaptureEvent, type CaptureState } from '../recorder/countdown';
import type { Recorder, RecorderState } from '../recorder/Recorder';

export const RECORD_LABEL = 'Record a clip (3 second countdown)';
export const CANCEL_LABEL = 'Cancel countdown';
export const STOP_LABEL = 'Stop recording';

const SVG_NS = 'http://www.w3.org/2000/svg';
const RING_R = 29;
const RING_C = 2 * Math.PI * RING_R;
const TICK_MS = 50;

function svgEl<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string>): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  return el;
}

/** Restarts a CSS animation on `el` by toggling `cls` across a reflow. */
function replay(el: Element, cls: string): void {
  el.classList.remove(cls);
  void (el as HTMLElement).getBoundingClientRect();
  el.classList.add(cls);
}

/** Short countdown blips (WebAudio, created on the first press, a user gesture). */
class Beeper {
  private ctx: AudioContext | null = null;
  wake(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume().catch(() => {});
      return;
    }
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    try {
      this.ctx = new AC();
    } catch {
      this.ctx = null;
    }
  }
  beep(freq: number, ms: number): void {
    const ctx = this.ctx;
    if (!ctx) return;
    try {
      const t = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.18, t + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + ms / 1000);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t);
      osc.stop(t + ms / 1000 + 0.02);
    } catch {
      /* audio is optional */
    }
  }
  dispose(): void {
    void this.ctx?.close().catch(() => {});
    this.ctx = null;
  }
}

/**
 * The big record button in the centre of the control bar (HTML outside the
 * Output_Canvas, never captured). Tap: 3-2-1 countdown (big numerals with a
 * ring tick each second and a blip), then a white flash and recording; the
 * button turns into a stop button whose ring fills with the elapsed time.
 * Tap during the countdown cancels. Driven by the pure captureStep machine.
 */
export class RecordButton {
  readonly button: HTMLButtonElement;
  private readonly recorder: Recorder;
  private readonly message: HTMLElement;
  private readonly countdown: HTMLElement;
  private readonly numeral: HTMLElement;
  private readonly flash: HTMLElement;
  private readonly ring: SVGCircleElement;
  private readonly clipMs: () => number;
  private readonly beeper = new Beeper();
  private state: CaptureState = IDLE;
  private timer: ReturnType<typeof setInterval> | null = null;
  private invite = false;
  private readonly unsubscribe: () => void;
  /** Called whenever the capture state changes (the App uses it for the hint). */
  onStateChange: ((s: CaptureState) => void) | null = null;

  /** `clipMs` gives the recording length chosen at the moment recording begins. */
  constructor(container: HTMLElement, overlayHost: HTMLElement, recorder: Recorder, clipMs: () => number) {
    this.recorder = recorder;
    this.clipMs = clipMs;
    const wrap = document.createElement('div');
    wrap.className = 'record-wrap';

    this.button = document.createElement('button');
    this.button.type = 'button';
    this.button.className = 'record-button';
    this.button.addEventListener('click', () => this.press());

    const svg = svgEl('svg', { viewBox: '0 0 72 72', 'aria-hidden': 'true', class: 'record-icon' });
    const track = svgEl('circle', { class: 'record-track', cx: '36', cy: '36', r: String(RING_R) });
    const ring = svgEl('circle', { class: 'record-ring', cx: '36', cy: '36', r: String(RING_R), transform: 'rotate(-90 36 36)' });
    ring.style.strokeDasharray = String(RING_C);
    ring.style.setProperty('--ring-c', String(RING_C));
    const dot = svgEl('rect', { class: 'record-dot', x: '16', y: '16', width: '40', height: '40', rx: '20' });
    this.ring = ring;
    svg.append(track, ring, dot);
    this.button.appendChild(svg);

    // Errors (unsupported browser, failed save): read out, and shown as the button title.
    this.message = document.createElement('div');
    this.message.className = 'sr-only';
    this.message.setAttribute('role', 'status');
    this.message.setAttribute('aria-live', 'polite');

    wrap.append(this.button, this.message);
    container.appendChild(wrap);

    // Countdown overlay: numeral inside a ticking ring, centre screen.
    this.countdown = document.createElement('div');
    this.countdown.className = 'countdown';
    this.countdown.hidden = true;
    this.countdown.setAttribute('aria-hidden', 'true');
    const cRing = svgEl('svg', { viewBox: '0 0 200 200', class: 'countdown-ring' });
    cRing.append(
      svgEl('circle', { class: 'cd-track', cx: '100', cy: '100', r: '90' }),
      svgEl('circle', { class: 'cd-tick', cx: '100', cy: '100', r: '90', transform: 'rotate(-90 100 100)', pathLength: '100' }),
    );
    this.numeral = document.createElement('span');
    this.numeral.className = 'countdown-num';
    this.countdown.append(cRing, this.numeral);
    this.flash = document.createElement('div');
    this.flash.className = 'flash';
    overlayHost.append(this.countdown, this.flash);

    this.unsubscribe = recorder.onChange((s) => this.onRecorder(s));
    this.render();
  }

  get capture(): CaptureState {
    return this.state;
  }

  /** Countdown or recording in progress. */
  get busy(): boolean {
    return this.state.kind !== 'idle';
  }

  /** Subtle pulse inviting a recording (while the portal is open). */
  setInvite(on: boolean): void {
    if (on === this.invite) return;
    this.invite = on;
    this.button.classList.toggle('invite', on);
  }

  /** Record / cancel / stop, as a tap on the button (R / Space). */
  press(): void {
    if (this.recorder.state.status === 'unsupported') return;
    this.beeper.wake();
    this.dispatch({ type: 'press', nowMs: performance.now() });
  }

  /** Cancels a running countdown (Escape); true when one was cancelled. */
  cancel(): boolean {
    if (this.state.kind !== 'counting') return false;
    this.dispatch({ type: 'cancel' });
    return true;
  }

  dispose(): void {
    this.stopTimer();
    this.unsubscribe();
    this.beeper.dispose();
    this.countdown.remove();
    this.flash.remove();
  }

  private dispatch(ev: CaptureEvent): void {
    const prev = this.state;
    const step = captureStep(prev, ev);
    this.state = step.state;
    if (step.state !== prev) this.render();
    for (const e of step.effects) this.run(e);
    if (step.state !== prev) this.onStateChange?.(this.state);
  }

  private run(e: CaptureEffect): void {
    switch (e.type) {
      case 'beep':
        this.beeper.beep(660, 90);
        this.numeral.textContent = String(e.count);
        replay(this.countdown, 'tick');
        return;
      case 'begin':
        this.beeper.beep(990, 180);
        replay(this.flash, 'go');
        this.recorder.start(this.clipMs());
        // A recorder that could not start reports idle / error synchronously.
        if (!this.recorder.isRecording) this.dispatch({ type: 'recorderIdle' });
        return;
      case 'stop':
        this.recorder.stop();
        return;
    }
  }

  private onRecorder(s: RecorderState): void {
    if (s.status !== 'recording' && this.state.kind === 'recording') this.dispatch({ type: 'recorderIdle' });
    this.render();
  }

  private stopTimer(): void {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
  }

  private render(): void {
    const s = this.recorder.state;
    const kind = this.state.kind;
    if (kind === 'counting' && this.timer === null) {
      this.timer = setInterval(() => this.dispatch({ type: 'tick', nowMs: performance.now() }), TICK_MS);
    } else if (kind !== 'counting') {
      this.stopTimer();
    }
    this.countdown.hidden = kind !== 'counting';
    // The stop ring fills over the chosen length; fixed once recording runs.
    if (kind !== 'recording') this.ring.style.setProperty('--ring-ms', `${this.clipMs()}ms`);
    const b = this.button;
    b.disabled = s.status === 'unsupported';
    b.classList.toggle('counting', kind === 'counting');
    b.classList.toggle('recording', kind === 'recording');
    const label = kind === 'counting' ? CANCEL_LABEL : kind === 'recording' ? STOP_LABEL : RECORD_LABEL;
    b.setAttribute('aria-label', label);
    const err = s.status === 'error' || s.status === 'unsupported' ? s.message : '';
    b.title = err || label;
    this.message.textContent = err;
  }
}
