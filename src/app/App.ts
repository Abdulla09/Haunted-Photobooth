import { CameraError, CameraService } from '../camera/CameraService'
import { classify, type GestureClass } from '../gesture/classify'
import { GestureDetector } from '../gesture/GestureDetector'
import { GlContext } from '../gl/GlContext'
import { GlState } from '../gl/GlState'
import { createTarget, disposeTarget, type Target } from '../gl/Targets'
import { createMaskTexture, createVideoTexture, uploadMask, uploadVideoFrame } from '../gl/Textures'
import type { FaceResult } from '../inference/FaceTracker'
import { headPoseFromLandmarks, INVALID_HEAD, smoothHead, type HeadPose } from '../inference/faceMath'
import type { HandResult } from '../inference/HandTracker'
import { InferenceScheduler } from '../inference/InferenceScheduler'
import type { PoseResult } from '../inference/PoseTracker'
import { bodyFromPoseLandmarks, createBodyState, FaceSmoother, smoothBody } from '../inference/poseMath'
import type { MaskResult } from '../inference/Segmenter'
import { ModeController } from '../mode/ModeController'
import { createHandsState, mirrorHandPoints } from '../passes/gloveMath'
import type { FrameState } from '../passes/Pass'
import { Pipeline } from '../passes/Pipeline'
import { twosIndex } from '../passes/twos'
import { Recorder } from '../recorder/Recorder'
import { ShatterDriver } from '../shatter/ShatterDriver'
import { timeline } from '../shatter/timeline'
import { DebugOverlay } from '../ui/DebugOverlay'
import { Hints } from '../ui/Hints'
import { RecordButton } from '../ui/RecordButton'
import { BackgroundToggle } from '../ui/BackgroundToggle'
import { browserStorage, loadBackgroundEffect, saveBackgroundEffect } from '../ui/backgroundPref'
import { PermissionScreen } from '../ui/PermissionScreen'
import { WebGLMissingScreen } from '../ui/WebGLMissingScreen'
import { CONFIG } from './config'
import { fitRect } from './fitRect'
import { LatestSlot } from './LatestSlot'
import { SteppedClock } from './SteppedClock'

/** A hand sample older than this is treated as "no hand". */
const HAND_STALE_MS = 500
/** A face sample older than this is ignored; the last pose is held this long after the face is lost. */
const FACE_STALE_MS = 400
const FACE_HOLD_MS = 400
/** Same staleness / hold rules for the body pose. */
const POSE_STALE_MS = 400
const POSE_HOLD_MS = 400

function byId(id: string): HTMLElement {
  const el = document.getElementById(id)
  if (!el) throw new Error(`Missing #${id} in index.html`)
  return el
}

/** Application root: bootstraps GL, camera and inference, then runs the render loop. */
export class App {
  private readonly canvas = byId('canvas') as HTMLCanvasElement
  private readonly overlays = byId('overlays')
  private readonly screens = byId('screens')

  private readonly driver = new ShatterDriver()
  private readonly mode = new ModeController(this.driver)
  private readonly hints = new Hints(byId('hint'), this.mode)
  private readonly gestures = new GestureDetector()
  private readonly clock = new SteppedClock()
  private readonly handSlot = new LatestSlot<HandResult>()
  private readonly maskSlot = new LatestSlot<MaskResult>()
  private readonly faceSlot = new LatestSlot<FaceResult>()
  private readonly poseSlot = new LatestSlot<PoseResult>()
  private readonly camera = new CameraService()
  private readonly pipeline = new Pipeline()

  private ctx: GlContext | null = null
  private debug: DebugOverlay | null = null
  private inference: InferenceScheduler | null = null
  private recorder: Recorder | null = null
  private permission: PermissionScreen | null = null

  private videoTex: WebGLTexture | null = null
  private maskTex: WebGLTexture | null = null
  private targets: { monster: Target; grade: Target; normal: Target } | null = null

  private rafId = 0
  private loopStarted = false
  private disposed = false
  private canvasW = 0
  private canvasH = 0
  private lastMaskVersion = 0
  private hasMask = false
  private center = { x: 0.5, y: 0.5 }
  private gestureClass: GestureClass = 'other'
  private head: HeadPose = { ...INVALID_HEAD }
  private headTarget: HeadPose = { ...INVALID_HEAD }
  private lastFaceVersion = 0
  private lastHeadSeenMs = -Infinity
  private readonly faceSmoother = new FaceSmoother()
  private lastFaceSeenMs = -Infinity
  private readonly body = createBodyState()
  private readonly bodyTarget = createBodyState()
  private lastPoseVersion = 0
  private lastBodySeenMs = -Infinity
  /** Fresh hand landmarks for the glove material (up to two hands). */
  private readonly hands = createHandsState()
  private lastFrameMs = 0
  /** Monster_Mode noir background (off = plain room); persisted in localStorage. */
  private backgroundEffect = loadBackgroundEffect(browserStorage())
  private bgToggle: BackgroundToggle | null = null

  private readonly onResize = (): void => this.layoutCss()
  private readonly onPageHide = (): void => this.dispose()
  private readonly onKeyDown = (e: KeyboardEvent): void => this.handleKey(e)

  async start(): Promise<void> {
    // Keyboard and lifecycle listeners are active from the start.
    window.addEventListener('keydown', this.onKeyDown)
    window.addEventListener('resize', this.onResize)
    window.addEventListener('pagehide', this.onPageHide)

    const ctx = GlContext.create(this.canvas)
    if (!ctx) {
      WebGLMissingScreen.show(this.screens)
      this.hints.setScreenVisible(true)
      return
    }
    this.ctx = ctx
    ctx.onContextLost(() => this.handleContextLost())
    const gl = ctx.gl
    GlState.applyBaseline(gl)
    this.videoTex = createVideoTexture(gl)
    this.maskTex = createMaskTexture(gl)
    this.pipeline.init(ctx)
    GlState.applyBaseline(gl)
    this.mode.onChange((next) => {
      // Fresh wedge layout for every transition.
      if (next === 'transitioning') this.pipeline.beginShatter((Math.random() * 0x7fffffff) | 0)
    })
    this.debug = new DebugOverlay(this.overlays, this.canvas)
    this.recorder = new Recorder(this.canvas)
    const recordButton = new RecordButton(byId('record'), this.recorder)
    this.bgToggle = new BackgroundToggle(this.backgroundEffect, () => this.setBackgroundEffect(!this.backgroundEffect))
    recordButton.addControl(this.bgToggle.button)

    this.permission = new PermissionScreen(
      this.screens,
      async () => {
        await this.camera.start()
        this.onCameraReady()
      },
      (visible) => this.hints.setScreenVisible(visible),
    )

    try {
      await this.camera.start()
      this.onCameraReady()
    } catch (err) {
      const kind = err instanceof CameraError ? err.kind : 'unavailable'
      this.permission.show(kind)
    }
  }

  private onCameraReady(): void {
    if (this.disposed) return
    if (!this.inference) {
      this.inference = new InferenceScheduler({
        video: this.camera.video,
        handSlot: this.handSlot,
        maskSlot: this.maskSlot,
        faceSlot: this.faceSlot,
        poseSlot: this.poseSlot,
      })
      // Never awaited by the render loop.
      void this.inference.start()
    }
    if (!this.loopStarted) {
      this.loopStarted = true
      this.rafId = requestAnimationFrame(this.frame)
    }
  }

  private handleKey(e: KeyboardEvent): void {
    if (e.code === 'Space') {
      e.preventDefault()
      const now = performance.now()
      if (this.mode.state === 'normal') {
        this.mode.dispatch({ type: 'trigger', fistPosition: { x: 0.5, y: 0.5 } }, now)
      } else if (this.mode.state === 'monster') {
        this.mode.dispatch({ type: 'return' }, now)
      }
    } else if (e.code === 'KeyD' && !e.repeat) {
      this.debug?.toggle()
    } else if (e.code === 'KeyB' && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey) {
      this.setBackgroundEffect(!this.backgroundEffect)
    }
  }

  /** Turns the Monster_Mode background effect on or off (takes effect on the next frame). */
  setBackgroundEffect(on: boolean): void {
    this.backgroundEffect = on
    saveBackgroundEffect(browserStorage(), on)
    this.bgToggle?.set(on)
  }

  /** Recomputes only the CSS rectangle; the canvas resolution is untouched. */
  private layoutCss(): void {
    if (this.canvasW === 0) return
    const r = fitRect(
      { w: window.innerWidth, h: window.innerHeight },
      { w: this.canvasW, h: this.canvasH },
    )
    this.canvas.style.width = `${r.w}px`
    this.canvas.style.height = `${r.h}px`
  }

  /** Sets canvas resolution (max 1280 wide) and render targets from the video size. */
  private ensureCanvasSize(vw: number, vh: number): void {
    const ctx = this.ctx
    if (!ctx) return
    const w = Math.min(vw, CONFIG.MAX_CANVAS_WIDTH)
    const h = Math.max(1, Math.round((w * vh) / vw))
    if (w === this.canvasW && h === this.canvasH) return
    this.canvasW = w
    this.canvasH = h
    ctx.setSize(w, h)
    const gl = ctx.gl
    if (this.targets) {
      disposeTarget(gl, this.targets.monster)
      disposeTarget(gl, this.targets.grade)
      disposeTarget(gl, this.targets.normal)
    }
    this.targets = { monster: createTarget(gl, w, h), grade: createTarget(gl, w, h), normal: createTarget(gl, w, h) }
    this.pipeline.resize(w, h)
    this.layoutCss()
  }

  private readonly frame = (nowMs: number): void => {
    if (this.disposed || !this.ctx || this.ctx.lost) return
    this.rafId = requestAnimationFrame(this.frame)

    const video = this.camera.video
    // Skip until the camera has produced a frame.
    if (video.videoWidth <= 0 || video.readyState < 2) return
    this.ensureCanvasSize(video.videoWidth, video.videoHeight)
    const targets = this.targets
    if (!targets || !this.videoTex || !this.maskTex) return

    const gl = this.ctx.gl

    // Latest inference results (non-blocking reads).
    const hand = this.handSlot.read()
    const mask = this.maskSlot.read()

    const lm =
      hand.value?.landmarks && nowMs - hand.value.timestampMs <= HAND_STALE_MS
        ? hand.value.landmarks
        : null
    this.gestureClass = lm ? classify(lm) : 'other'
    // Gloves: every tracked hand (gestures use only `lm`, the primary hand).
    let gloves = 0
    if (lm) for (const h of hand.value?.hands ?? []) if (mirrorHandPoints(h, this.hands, gloves)) gloves++
    this.hands.count = gloves
    const event = this.gestures.update(lm, nowMs, this.mode.state)
    if (event && !this.mode.dispatch(event, nowMs)) this.gestures.rearm()

    if (mask.value && mask.version !== this.lastMaskVersion) {
      this.lastMaskVersion = mask.version
      if (mask.value.width === CONFIG.MASK_SIZE && mask.value.height === CONFIG.MASK_SIZE) {
        uploadMask(gl, this.maskTex, mask.value.data)
        this.hasMask = true
      }
      this.center = mask.value.center
    }

    const dt = this.lastFrameMs ? Math.min(250, nowMs - this.lastFrameMs) : 0
    this.lastFrameMs = nowMs
    this.updateFace(nowMs, dt, video.videoWidth / video.videoHeight)
    this.updateBody(nowMs, dt)

    const tick = this.clock.update(nowMs)
    uploadVideoFrame(gl, this.videoTex, video)

    // Advance the shatter on the stepped clock; may flip the mode to Monster.
    this.driver.update((tick.step * 1000) / CONFIG.STEP_RATE, nowMs)
    const transition =
      this.mode.state === 'transitioning'
        ? { progress: timeline(this.driver.elapsedMs), origin: this.driver.origin }
        : null

    const state: FrameState = {
      gl,
      nowMs,
      step: tick.step,
      stepTimeSec: tick.stepTimeSec,
      twos: twosIndex(nowMs),
      mode: this.mode.state,
      backgroundEffect: this.backgroundEffect,
      burstStartMs: this.mode.burstStartMs,
      size: { w: this.canvasW, h: this.canvasH },
      textures: { video: this.videoTex, mask: this.maskTex },
      maskVersion: mask.version,
      personCenter: this.center,
      head: this.head,
      face: this.faceSmoother.state,
      body: this.body,
      hands: this.hands,
      hasSegmenter: (this.inference?.hasSegmenter ?? false) && this.hasMask,
      transition,
      targets,
    }
    this.pipeline.render(state)
    GlState.assertBaseline(gl)
    // Same task as drawing, so requestFrame captures the just-drawn buffer.
    this.recorder?.onFrame(nowMs)

    this.debug?.update({
      nowMs,
      hand: hand.value,
      mask: mask.value,
      maskVersion: mask.version,
      gesture: this.gestureClass,
      mode: this.mode.state,
      handMs: this.inference?.stats.handMs ?? 0,
      segMs: this.inference?.stats.segMs ?? 0,
      faceMs: this.inference?.stats.faceMs ?? 0,
      poseMs: this.inference?.stats.poseMs ?? 0,
      head: this.head,
      face: this.faceSmoother.state,
      body: this.body,
    })
  }

  /**
   * Smooths the head pose and the full face state toward the latest fresh face
   * sample; holds them briefly when the face is lost.
   */
  private updateFace(nowMs: number, dt: number, aspect: number): void {
    const face = this.faceSlot.read()
    if (face.value && face.version !== this.lastFaceVersion) {
      this.lastFaceVersion = face.version
      const v = face.value
      this.headTarget = headPoseFromLandmarks(v.landmarks, v.blend.jawOpen, aspect)
      this.faceSmoother.setRawTarget(v.landmarks, v.matrix, v.blend)
    }
    const fresh = face.value !== undefined && nowMs - face.value.timestampMs < FACE_STALE_MS
    if (fresh && this.headTarget.valid) {
      this.head = smoothHead(this.head, this.headTarget, dt)
      this.lastHeadSeenMs = nowMs
    } else if (this.head.valid && nowMs - this.lastHeadSeenMs > FACE_HOLD_MS) {
      this.head = { ...INVALID_HEAD }
    }
    if (fresh && this.faceSmoother.step(dt)) {
      this.lastFaceSeenMs = nowMs
    } else if (this.faceSmoother.state.valid && nowMs - this.lastFaceSeenMs > FACE_HOLD_MS) {
      this.faceSmoother.invalidate()
    }
  }

  /** Smooths the body joints toward the latest fresh pose sample; holds them briefly when lost. */
  private updateBody(nowMs: number, dt: number): void {
    const pose = this.poseSlot.read()
    if (pose.value && pose.version !== this.lastPoseVersion) {
      this.lastPoseVersion = pose.version
      if (!bodyFromPoseLandmarks(pose.value.landmarks, this.bodyTarget)) this.bodyTarget.valid = false
    }
    const fresh = pose.value !== undefined && nowMs - pose.value.timestampMs < POSE_STALE_MS
    if (fresh && this.bodyTarget.valid) {
      smoothBody(this.body, this.bodyTarget, dt)
      this.lastBodySeenMs = nowMs
    } else if (this.body.valid && nowMs - this.lastBodySeenMs > POSE_HOLD_MS) {
      this.body.valid = false
    }
  }

  private handleContextLost(): void {
    cancelAnimationFrame(this.rafId)
    const root = document.createElement('div')
    root.className = 'screen context-lost-screen'
    root.setAttribute('role', 'alert')
    const title = document.createElement('h1')
    title.textContent = 'Graphics context lost'
    const body = document.createElement('p')
    body.textContent = 'The graphics context was lost. Reload the page to continue.'
    const button = document.createElement('button')
    button.type = 'button'
    button.textContent = 'Reload'
    button.addEventListener('click', () => window.location.reload())
    root.append(title, body, button)
    this.screens.appendChild(root)
    this.hints.setScreenVisible(true)
    button.focus()
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    cancelAnimationFrame(this.rafId)
    window.removeEventListener('keydown', this.onKeyDown)
    window.removeEventListener('resize', this.onResize)
    window.removeEventListener('pagehide', this.onPageHide)
    this.recorder?.dispose()
    this.inference?.stop()
    this.camera.stop()
    const ctx = this.ctx
    if (ctx && !ctx.lost) {
      const gl = ctx.gl
      this.pipeline.dispose()
      if (this.targets) {
        disposeTarget(gl, this.targets.monster)
        disposeTarget(gl, this.targets.grade)
        disposeTarget(gl, this.targets.normal)
      }
      if (this.videoTex) gl.deleteTexture(this.videoTex)
      if (this.maskTex) gl.deleteTexture(this.maskTex)
    }
  }
}
