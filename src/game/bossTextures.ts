import * as THREE from 'three'

function hash(n: number): number {
  const x = Math.sin(n * 127.1) * 43758.5453
  return x - Math.floor(x)
}

function makeCanvas(size: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  return { canvas, ctx: canvas.getContext('2d')! }
}

function toTexture(canvas: HTMLCanvasElement, repeat = 2): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.wrapS = THREE.RepeatWrapping
  tex.wrapT = THREE.RepeatWrapping
  tex.repeat.set(repeat, repeat)
  tex.anisotropy = 4
  tex.needsUpdate = true
  return tex
}

export function makeRustTexture(kind: 'crusher' | 'reaper'): THREE.CanvasTexture {
  const size = 512
  const { canvas, ctx } = makeCanvas(size)
  if (kind === 'crusher') {
    ctx.fillStyle = '#b56a3e'
    ctx.fillRect(0, 0, size, size)
  } else {
    ctx.fillStyle = '#5d7358'
    ctx.fillRect(0, 0, size, size)
  }

  for (let i = 0; i < 2200; i++) {
    const x = hash(i * 3.1) * size
    const y = hash(i * 7.7) * size
    const r = 4 + hash(i * 1.9) * 28
    if (kind === 'crusher') {
      const rust = 90 + hash(i) * 90
      ctx.fillStyle = `rgba(${rust + 40}, ${40 + hash(i + 2) * 40}, ${18 + hash(i + 4) * 16}, ${0.08 + hash(i + 5) * 0.18})`
    } else {
      ctx.fillStyle = `rgba(${40 + hash(i) * 30}, ${70 + hash(i + 2) * 50}, ${36 + hash(i + 4) * 24}, ${0.1 + hash(i + 5) * 0.16})`
    }
    ctx.beginPath()
    ctx.ellipse(x, y, r, r * (0.4 + hash(i + 8) * 0.5), hash(i + 9) * Math.PI, 0, Math.PI * 2)
    ctx.fill()
  }

  ctx.strokeStyle = kind === 'crusher' ? 'rgba(40, 18, 10, 0.45)' : 'rgba(12, 22, 14, 0.5)'
  ctx.lineWidth = 1.4
  for (let i = 0; i < 70; i++) {
    ctx.beginPath()
    let x = hash(i * 11) * size
    let y = hash(i * 13) * size
    ctx.moveTo(x, y)
    for (let s = 0; s < 5; s++) {
      x += (hash(i * 17 + s) - 0.5) * 70
      y += (hash(i * 19 + s) - 0.5) * 70
      ctx.lineTo(x, y)
    }
    ctx.stroke()
  }

  for (let i = 0; i < 40; i++) {
    const x = hash(i * 23) * size
    const y = hash(i * 29) * size
    ctx.fillStyle = kind === 'crusher' ? 'rgba(210, 170, 90, 0.18)' : 'rgba(140, 220, 120, 0.12)'
    ctx.fillRect(x, y, 8 + hash(i) * 18, 2)
  }

  return toTexture(canvas, kind === 'crusher' ? 1.6 : 1.8)
}

export function makeArmorTexture(kind: 'crusher' | 'reaper'): THREE.CanvasTexture {
  const size = 512
  const { canvas, ctx } = makeCanvas(size)
  ctx.fillStyle = kind === 'crusher' ? '#8a5438' : '#3e4c40'
  ctx.fillRect(0, 0, size, size)

  const plate = kind === 'crusher' ? 78 : 64
  for (let y = 0; y < size; y += plate) {
    for (let x = 0; x < size; x += plate) {
      const shade = 0.75 + hash(x * 0.1 + y) * 0.3
      if (kind === 'crusher') {
        ctx.fillStyle = `rgb(${Math.round(168 * shade)}, ${Math.round(96 * shade)}, ${Math.round(58 * shade)})`
      } else {
        ctx.fillStyle = `rgb(${Math.round(86 * shade)}, ${Math.round(112 * shade)}, ${Math.round(78 * shade)})`
      }
      ctx.fillRect(x + 3, y + 3, plate - 6, plate - 6)
      ctx.strokeStyle = 'rgba(0,0,0,0.45)'
      ctx.strokeRect(x + 3, y + 3, plate - 6, plate - 6)
      ctx.fillStyle = 'rgba(255, 220, 160, 0.12)'
      ctx.fillRect(x + 8, y + 8, 6, 6)
      ctx.fillRect(x + plate - 16, y + plate - 16, 6, 6)
    }
  }

  if (kind === 'reaper') {
    ctx.fillStyle = 'rgba(210, 230, 70, 0.22)'
    for (let i = -size; i < size * 2; i += 28) {
      ctx.beginPath()
      ctx.moveTo(i, 0)
      ctx.lineTo(i + 14, 0)
      ctx.lineTo(i + 14 - size, size)
      ctx.lineTo(i - size, size)
      ctx.closePath()
      ctx.fill()
    }
  }

  return toTexture(canvas, 1.4)
}

export function makeCrackTexture(kind: 'crusher' | 'reaper'): THREE.CanvasTexture {
  const size = 512
  const { canvas, ctx } = makeCanvas(size)
  ctx.fillStyle = '#000000'
  ctx.fillRect(0, 0, size, size)
  ctx.lineCap = 'round'
  ctx.shadowBlur = 12
  ctx.shadowColor = kind === 'crusher' ? '#ff6a22' : '#66ff88'
  ctx.strokeStyle = kind === 'crusher' ? '#ffb060' : '#b8ffcc'
  for (let i = 0; i < 18; i++) {
    ctx.lineWidth = 1.5 + hash(i) * 2.5
    ctx.beginPath()
    let x = hash(i * 5) * size
    let y = hash(i * 9) * size
    ctx.moveTo(x, y)
    for (let s = 0; s < 7; s++) {
      x += (hash(i * 21 + s) - 0.5) * 90
      y += (hash(i * 27 + s) - 0.5) * 90
      ctx.lineTo(x, y)
    }
    ctx.stroke()
  }
  const tex = toTexture(canvas, 1.2)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

export function makeHazardTexture(): THREE.CanvasTexture {
  const size = 256
  const { canvas, ctx } = makeCanvas(size)
  ctx.fillStyle = '#1a1c14'
  ctx.fillRect(0, 0, size, size)
  ctx.fillStyle = '#d6e04a'
  for (let i = -size; i < size * 2; i += 36) {
    ctx.beginPath()
    ctx.moveTo(i, 0)
    ctx.lineTo(i + 18, 0)
    ctx.lineTo(i + 18 - size, size)
    ctx.lineTo(i - size, size)
    ctx.closePath()
    ctx.fill()
  }
  return toTexture(canvas, 2)
}
