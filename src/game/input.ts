export class Input {
  readonly keys = new Set<string>()
  readonly pressed = new Set<string>()
  mouseDX = 0
  mouseDY = 0
  dragging = false
  pointerLocked = false

  private dragMoved = 0
  private leftClick = false
  private rightClick = false
  private canvas: HTMLCanvasElement

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas
    window.addEventListener('keydown', this.onKeyDown)
    window.addEventListener('keyup', this.onKeyUp)
    window.addEventListener('blur', this.onBlur)
    canvas.addEventListener('pointerdown', this.onPointerDown)
    window.addEventListener('pointermove', this.onPointerMove)
    window.addEventListener('pointerup', this.onPointerUp)
    canvas.addEventListener('contextmenu', this.onContext)
    canvas.addEventListener('wheel', this.onWheel, { passive: true })
  }

  beginFrame(): void {
    this.mouseDX = 0
    this.mouseDY = 0
  }

  endFrame(): void {
    this.pressed.clear()
    this.leftClick = false
    this.rightClick = false
  }

  down(code: string): boolean {
    return this.keys.has(code)
  }

  just(code: string): boolean {
    return this.pressed.has(code)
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

  axis(): { x: number; z: number } {
    let x = 0
    let z = 0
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

  dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown)
    window.removeEventListener('keyup', this.onKeyUp)
    window.removeEventListener('blur', this.onBlur)
    this.canvas.removeEventListener('pointerdown', this.onPointerDown)
    window.removeEventListener('pointermove', this.onPointerMove)
    window.removeEventListener('pointerup', this.onPointerUp)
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
    this.keys.clear()
  }

  private onPointerDown = (e: PointerEvent): void => {
    this.canvas.setPointerCapture(e.pointerId)
    this.dragging = true
    this.dragMoved = 0
    if (e.button === 2) this.rightClick = true
  }

  private onPointerMove = (e: PointerEvent): void => {
    if (!this.dragging) return
    this.mouseDX += e.movementX
    this.mouseDY += e.movementY
    this.dragMoved += Math.hypot(e.movementX, e.movementY)
  }

  private onPointerUp = (e: PointerEvent): void => {
    if (e.button === 0 && this.dragMoved < 7) this.leftClick = true
    this.dragging = false
  }

  private onContext = (e: Event): void => {
    e.preventDefault()
  }

  private onWheel = (): void => {
    /* reserved for future zoom */
  }
}
