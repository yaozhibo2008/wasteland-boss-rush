export class Input {
  readonly keys = new Set<string>()
  readonly pressed = new Set<string>()
  mouseDX = 0
  mouseDY = 0
  dragging = false
  pointerLocked = false
  wheelDelta = 0
  touchAxisX = 0
  touchAxisZ = 0

  private dragMoved = 0
  private leftClick = false
  private rightClick = false
  private canvas: HTMLCanvasElement
  private orbitArmed = false
  private activePointer: number | null = null
  private readonly dragThreshold = 8

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas
    window.addEventListener('keydown', this.onKeyDown)
    window.addEventListener('keyup', this.onKeyUp)
    window.addEventListener('blur', this.onBlur)
    canvas.addEventListener('pointerdown', this.onPointerDown)
    window.addEventListener('pointermove', this.onPointerMove)
    window.addEventListener('pointerup', this.onPointerUp)
    window.addEventListener('pointercancel', this.onPointerUp)
    canvas.addEventListener('contextmenu', this.onContext)
    canvas.addEventListener('wheel', this.onWheel, { passive: false })
  }

  beginFrame(): void {
    this.mouseDX = 0
    this.mouseDY = 0
  }

  endFrame(): void {
    this.pressed.clear()
    this.leftClick = false
    this.rightClick = false
    this.wheelDelta = 0
  }

  down(code: string): boolean {
    return this.keys.has(code)
  }

  just(code: string): boolean {
    return this.pressed.has(code)
  }

  press(code: string): void {
    if (this.keys.has(code)) return
    this.keys.add(code)
    this.pressed.add(code)
  }

  release(code: string): void {
    this.keys.delete(code)
  }

  tap(code: string): void {
    this.pressed.add(code)
    this.keys.add(code)
    window.setTimeout(() => this.keys.delete(code), 40)
  }

  setTouchAxis(x: number, z: number): void {
    this.touchAxisX = x
    this.touchAxisZ = z
  }

  consumeLeft(): boolean {
    const v = this.leftClick
    this.leftClick = false
    return v
  }

  consumeRight(): boolean {
    const v = this.rightClick
    this.rightClick = false
    return v
  }

  consumeWheel(): number {
    const v = this.wheelDelta
    this.wheelDelta = 0
    return v
  }

  axis(): { x: number; z: number } {
    let x = this.touchAxisX
    let z = this.touchAxisZ
    if (this.down('KeyA') || this.down('ArrowLeft')) x -= 1
    if (this.down('KeyD') || this.down('ArrowRight')) x += 1
    if (this.down('KeyW') || this.down('ArrowUp')) z += 1
    if (this.down('KeyS') || this.down('ArrowDown')) z -= 1
    const len = Math.hypot(x, z)
    if (len > 1) {
      x /= len
      z /= len
    }
    return { x, z }
  }

  clearHeld(): void {
    this.keys.clear()
    this.touchAxisX = 0
    this.touchAxisZ = 0
    this.dragging = false
    this.orbitArmed = false
  }

  dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown)
    window.removeEventListener('keyup', this.onKeyUp)
    window.removeEventListener('blur', this.onBlur)
    this.canvas.removeEventListener('pointerdown', this.onPointerDown)
    window.removeEventListener('pointermove', this.onPointerMove)
    window.removeEventListener('pointerup', this.onPointerUp)
    window.removeEventListener('pointercancel', this.onPointerUp)
    this.canvas.removeEventListener('contextmenu', this.onContext)
    this.canvas.removeEventListener('wheel', this.onWheel)
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    if (e.repeat) return
    const tag = (e.target as HTMLElement | null)?.tagName
    if (tag === 'INPUT' || tag === 'TEXTAREA') return
    this.keys.add(e.code)
    this.pressed.add(e.code)
    if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault()
  }

  private onKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code)
  }

  private onBlur = (): void => {
    this.clearHeld()
  }

  private onPointerDown = (e: PointerEvent): void => {
    this.canvas.setPointerCapture(e.pointerId)
    this.activePointer = e.pointerId
    this.orbitArmed = true
    this.dragging = false
    this.dragMoved = 0
    if (e.pointerType === 'mouse' && e.button === 0) this.leftClick = true
    if (e.button === 2) this.rightClick = true
  }

  private onPointerMove = (e: PointerEvent): void => {
    if (!this.orbitArmed) return
    if (this.activePointer != null && e.pointerId !== this.activePointer) return
    const dx = e.movementX
    const dy = e.movementY
    this.dragMoved += Math.hypot(dx, dy)
    if (this.dragMoved >= this.dragThreshold) {
      this.dragging = true
      this.mouseDX += dx
      this.mouseDY += dy
    }
  }

  private onPointerUp = (e: PointerEvent): void => {
    if (this.activePointer != null && e.pointerId !== this.activePointer) return
    this.dragging = false
    this.orbitArmed = false
    this.activePointer = null
  }

  private onContext = (e: Event): void => {
    e.preventDefault()
  }

  private onWheel = (e: WheelEvent): void => {
    e.preventDefault()
    this.wheelDelta += e.deltaY
  }
}
