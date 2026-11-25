import { CameraError, CameraService } from '../camera/CameraService'
import { GestureDetector, selectHands } from '../gesture/GestureDetector'
import { GlContext } from '../gl/GlContext'
import { GlState } from '../gl/GlState'
import { createTarget, disposeTarget, type Target } from '../gl/Targets'
import { createMaskTexture, createVideoTexture, uploadMask, uploadVideoFrame } from '../gl/Textures'
import type { FaceResult } from '../inference/FaceTracker'
import { headPoseFromLandmarks, INVALID_HEAD, smoothHead, type HeadPose } from '../inference/faceMath'
import type { HandResult } from '../inference/HandTracker'
import { InferenceScheduler } from '../inference/InferenceScheduler'
import { FaceSmoother } from '../inference/poseMath'
import type { MaskResult } from '../inference/Segmenter'
import type { FrameState } from '../passes/Pass'
import { Pipeline } from '../passes/Pipeline'
import { twosIndex } from '../passes/twos'
import { PortalController } from '../portal/PortalController'
import { clipDurationMs, nextClipLength, type ClipSeconds } from '../recorder/clipLength'
import { Recorder } from '../recorder/Recorder'
import { CLIP_OPTIONS, CLIP_PICKER_LABEL, clipFromId, clipId, type ClipId } from '../ui/clipPicker'
import { ControlBar } from '../ui/ControlBar'
import { RecordingPreview } from '../ui/RecordingPreview'
import { DebugOverlay } from '../ui/DebugOverlay'
import { HelpOverlay } from '../ui/HelpOverlay'
import { Hints } from '../ui/Hints'
import { RecordButton } from '../ui/RecordButton'
import { PickerGroup, ScenePicker } from '../ui/ScenePicker'
import {
  BACKGROUND_BUTTON_ICON,
  BACKGROUND_OPTIONS,
  BACKGROUND_PICKER_LABEL,
  MASK_BUTTON_ICON,
  MASK_OPTIONS,
  MASK_PICKER_LABEL,
} from '../ui/scenePickers'
import {
  browserStorage,
  loadBackground,
  loadClipLength,
  loadMask,
  loadHintDismissed,
  loadPortalOpens,
  saveBackground,
  saveClipLength,
  saveMask,
  saveHintDismissed,
  savePortalOpens,
} from '../ui/scenePref'
import { PermissionScreen } from '../ui/PermissionScreen'
import { WebGLMissingScreen } from '../ui/WebGLMissingScreen'
import { CONFIG } from './config'
import { fitRect } from './fitRect'
import { LatestSlot } from './LatestSlot'
import { BACKGROUND_IDS, cycleId, MASK_IDS, type BackgroundId, type MaskId } from './sceneOptions'

/** A hand sample older than this is treated as "no hand". */
const HAND_STALE_MS = 500
/** A face sample older than this is ignored; the last pose is held this long after the face is lost. */
const FACE_STALE_MS = 400
const FACE_HOLD_MS = 400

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

  private readonly hints = new Hints(byId('hint'), loadPortalOpens(browserStorage()), loadHintDismissed(browserStorage()), {
    onOpen: (n) => savePortalOpens(browserStorage(), n),
    onDismiss: () => saveHintDismissed(browserStorage()),
  })
  private readonly help = new HelpOverlay(byId('help'))
  private readonly gestures = new GestureDetector()
  private readonly portal = new PortalController()
  private readonly handSlot = new LatestSlot<HandResult>()
  private readonly maskSlot = new LatestSlot<MaskResult>()
  private readonly faceSlot = new LatestSlot<FaceResult>()
  private readonly camera = new CameraService()
  private readonly pipeline = new Pipeline()

  private ctx: GlContext | null = null
  private debug: DebugOverlay | null = null
  private inference: InferenceScheduler | null = null
  private recorder: Recorder | null = null
  private recordButton: RecordButton | null = null
  private preview: RecordingPreview | null = null
  private readonly pickers = new PickerGroup()
  private permission: PermissionScreen | null = null

  private videoTex: WebGLTexture | null = null
  private maskTex: WebGLTexture | null = null
  private targets: { monster: Target; grade: Target } | null = null

  private rafId = 0
  private loopStarted = false
  private disposed = false
  private canvasW = 0
  private canvasH = 0
  private lastMaskVersion = 0
  private hasMask = false
  private center = { x: 0.5, y: 0.5 }
  private head: HeadPose = { ...INVALID_HEAD }
  private headTarget: HeadPose = { ...INVALID_HEAD }
  private lastFaceVersion = 0
  private lastHeadSeenMs = -Infinity
  private readonly faceSmoother = new FaceSmoother()
  private lastFaceSeenMs = -Infinity
  private lastFrameMs = 0
  /** Comic background and head mask inside the portal; persisted in localStorage. */
  private background: BackgroundId = loadBackground(browserStorage())
  private mask: MaskId = loadMask(browserStorage())
  /** Recording length (5 / 10 / 15 s); persisted in localStorage. */
  private clipSeconds: ClipSeconds = loadClipLength(browserStorage())
  private clipPicker: ScenePicker<ClipId> | null = null
  private bgPicker: ScenePicker<BackgroundId> | null = null
  private maskPicker: ScenePicker<MaskId> | null = null

  private readonly onResize = (): void => this.layoutCss()
  private readonly onPageHide = (): void => this.dispose()
  private readonly onKeyDown = (e: KeyboardEvent): void => this.handleKey(e)

  async start(): Promise<void> {
    // Help: the '?' pulses while the gesture hint shows; opening it retires the hint.
    this.hints.onShowChange = (shown) => this.help.setPulse(shown)
    this.help.onToggle = (open) => {
      if (open) {
        this.pickers.closeAll()
        this.hints.dismiss()
      }
    }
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
    this.debug = new DebugOverlay(this.overlays, this.canvas)
    this.recorder = new Recorder(this.canvas)
    const bar = new ControlBar(byId('record'))
    const fx = byId('fx')
    this.recordButton = new RecordButton(bar.centre, fx, this.recorder, () => clipDurationMs(this.clipSeconds))
    this.recordButton.onStateChange = (s) => this.clipPicker?.setDisabled(s.kind !== 'idle')
    this.preview = new RecordingPreview(fx)
    this.recorder.onResult((rec) => this.preview?.show(rec))
    const env = { host: bar.carousel, paintLive: (c: HTMLCanvasElement) => this.paintLive(c) }
    // Timer on the left, background and mask on the right; one strip open at a time.
    this.clipPicker = new ScenePicker(CLIP_PICKER_LABEL, '', CLIP_OPTIONS, clipId(this.clipSeconds), (id) => this.setClipLength(clipFromId(id)), this.pickers, env, 'clip')
    this.bgPicker = new ScenePicker(BACKGROUND_PICKER_LABEL, BACKGROUND_BUTTON_ICON, BACKGROUND_OPTIONS, this.background, (id) => this.setBackground(id), this.pickers, env)
    this.maskPicker = new ScenePicker(MASK_PICKER_LABEL, MASK_BUTTON_ICON, MASK_OPTIONS, this.mask, (id) => this.setMask(id), this.pickers, env)
    bar.left.appendChild(this.clipPicker.root)
    bar.right.append(this.bgPicker.root, this.maskPicker.root)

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
    // The help dialog handles its own keys; no shortcuts while it is open.
    if (this.help.isOpen) return
    const plain = !e.ctrlKey && !e.metaKey && !e.altKey
    const onControl = e.target instanceof HTMLButtonElement || e.target instanceof HTMLInputElement
    if (e.key === 'Escape') {
      if (e.defaultPrevented) return
      // Innermost first: a picker carousel, the preview, then a running countdown.
      if (this.pickers.closeAll() || this.closePreview() || this.recordButton?.cancel()) e.preventDefault()
      return
    }
    if (this.preview?.isOpen) return
    if ((e.code === 'KeyR' || (e.code === 'Space' && !onControl)) && !e.repeat && plain && !e.shiftKey) {
      e.preventDefault()
      this.recordButton?.press()
    } else if (e.code === 'KeyT' && !e.repeat && plain && !e.shiftKey) {
      if (!this.recordButton?.busy) this.setClipLength(nextClipLength(this.clipSeconds))
    } else if (e.code === 'KeyD' && !e.repeat) {
      this.debug?.toggle()
    } else if (e.code === 'KeyB' && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey) {
      this.setBackground(cycleId(BACKGROUND_IDS, this.background, e.shiftKey ? -1 : 1))
    } else if (e.code === 'KeyM' && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey) {
      this.setMask(cycleId(MASK_IDS, this.mask, e.shiftKey ? -1 : 1))
    }
  }

  private closePreview(): boolean {
    if (!this.preview?.isOpen) return false
    this.preview.close()
    return true
  }

  /** Mirrored centre-square camera frame for the live picker thumbnail (Plain room). */
  private paintLive(c: HTMLCanvasElement): boolean {
    const v = this.camera.video
    if (v.videoWidth <= 0 || v.readyState < 2) return false
    const g = c.getContext('2d')
    if (!g) return false
    const s = Math.min(v.videoWidth, v.videoHeight)
    g.setTransform(-1, 0, 0, 1, c.width, 0)
    g.drawImage(v, (v.videoWidth - s) / 2, (v.videoHeight - s) / 2, s, s, 0, 0, c.width, c.height)
    g.setTransform(1, 0, 0, 1, 0, 0)
    return true
  }

  /** Selects the comic background (takes effect on the next frame). */
  setBackground(id: BackgroundId): void {
    this.background = id
    saveBackground(browserStorage(), id)
    this.bgPicker?.set(id)
  }

  /** Sets the recording length used by the next recording. */
  setClipLength(s: ClipSeconds): void {
    this.clipSeconds = s
    saveClipLength(browserStorage(), s)
    this.clipPicker?.set(clipId(s))
  }

  /** Selects the head mask (takes effect on the next frame). */
  setMask(id: MaskId): void {
    this.mask = id
    saveMask(browserStorage(), id)
    this.maskPicker?.set(id)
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
    }
    this.targets = { monster: createTarget(gl, w, h), grade: createTarget(gl, w, h) }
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

    // Frame_Gesture and portal state before rendering, so this frame already
    // uses the new state's pass list.
    const hands = selectHands(hand.value, nowMs, this.inference?.hasHands ?? false, HAND_STALE_MS)
    // Landmarks are normalized to the (video-shaped) hand input: compare distances like pixels.
    const gesture = this.gestures.update(hands, nowMs, video.videoWidth / video.videoHeight)
    const view = this.portal.update({ gestureActive: gesture.active, hands, nowMs })
    this.hints.update({
      nowMs,
      portal: view.state,
      handsVisible: hands.length > 0,
      busy: (this.recordButton?.busy ?? false) || this.pickers.anyOpen || (this.preview?.isOpen ?? false) || this.help.isOpen,
    })
    this.recordButton?.setInvite(view.state === 'open')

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

    uploadVideoFrame(gl, this.videoTex, video)

    const state: FrameState = {
      gl,
      nowMs,
      twos: twosIndex(nowMs),
      background: this.background,
      mask: this.mask,
      size: { w: this.canvasW, h: this.canvasH },
      textures: { video: this.videoTex, mask: this.maskTex },
      maskVersion: mask.version,
      personCenter: this.center,
      head: this.head,
      face: this.faceSmoother.state,
      hasSegmenter: (this.inference?.hasSegmenter ?? false) && this.hasMask,
      portal: view,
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
      lPoseCount: gesture.lPoseCount,
      frameGesture: gesture.active,
      portal: view.state,
      handMs: this.inference?.stats.handMs ?? 0,
      segMs: this.inference?.stats.segMs ?? 0,
      faceMs: this.inference?.stats.faceMs ?? 0,
      head: this.head,
      face: this.faceSmoother.state,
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
    this.recordButton?.dispose()
    this.preview?.dispose()
    this.help.dispose()
    this.clipPicker?.dispose()
    this.bgPicker?.dispose()
    this.maskPicker?.dispose()
    this.inference?.stop()
    this.camera.stop()
    const ctx = this.ctx
    if (ctx && !ctx.lost) {
      const gl = ctx.gl
      this.pipeline.dispose()
      if (this.targets) {
        disposeTarget(gl, this.targets.monster)
        disposeTarget(gl, this.targets.grade)
      }
      if (this.videoTex) gl.deleteTexture(this.videoTex)
      if (this.maskTex) gl.deleteTexture(this.maskTex)
    }
  }
}
