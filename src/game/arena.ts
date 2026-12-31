import * as THREE from 'three'
import type { LoadedAssets } from './assets'
import { ARENA_RADIUS, rand } from './math'

export type PropKind = 'drum' | 'crate' | 'can'

export interface ArenaProp {
  kind: PropKind
  root: THREE.Object3D
  x: number
  z: number
  radius: number
  hp: number
  alive: boolean
  explosive: boolean
}

export interface ArenaWorld {
  group: THREE.Group
  props: ArenaProp[]
  dust: THREE.Points
  embers: THREE.Points
  sun: THREE.DirectionalLight
  update(dt: number, time: number): void
}

function makeGroundTexture(): THREE.CanvasTexture {
  const size = 1024
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#8a6a4c'
  ctx.fillRect(0, 0, size, size)

  for (let i = 0; i < 1800; i++) {
    const x = Math.random() * size
    const y = Math.random() * size
    const r = 8 + Math.random() * 40
    ctx.fillStyle = `rgba(${70 + Math.random() * 50}, ${48 + Math.random() * 30}, ${28 + Math.random() * 18}, ${0.08 + Math.random() * 0.12})`
    ctx.beginPath()
    ctx.ellipse(x, y, r, r * 0.6, Math.random() * Math.PI, 0, Math.PI * 2)
    ctx.fill()
  }

  ctx.strokeStyle = 'rgba(30, 20, 14, 0.35)'
  ctx.lineWidth = 1.2
  for (let i = 0; i < 90; i++) {
    ctx.beginPath()
    let x = Math.random() * size
    let y = Math.random() * size
    ctx.moveTo(x, y)
    for (let s = 0; s < 6; s++) {
      x += (Math.random() - 0.5) * 80
      y += (Math.random() - 0.5) * 80
      ctx.lineTo(x, y)
    }
    ctx.stroke()
  }

  ctx.strokeStyle = 'rgba(210, 150, 80, 0.18)'
  ctx.lineWidth = 10
  ctx.beginPath()
  ctx.arc(size / 2, size / 2, size * 0.42, 0, Math.PI * 2)
  ctx.stroke()
  ctx.lineWidth = 3
  ctx.beginPath()
  ctx.arc(size / 2, size / 2, size * 0.18, 0, Math.PI * 2)
  ctx.stroke()

  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.wrapS = THREE.RepeatWrapping
  tex.wrapT = THREE.RepeatWrapping
  tex.anisotropy = 8
  return tex
}

function makeSky(): THREE.Mesh {
  const geo = new THREE.SphereGeometry(180, 32, 20)
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      topColor: { value: new THREE.Color('#3a2a48') },
      midColor: { value: new THREE.Color('#c46a3a') },
      botColor: { value: new THREE.Color('#f0b070') },
    },
    vertexShader: `
      varying vec3 vWorld;
      void main() {
        vec4 world = modelMatrix * vec4(position, 1.0);
        vWorld = world.xyz;
        gl_Position = projectionMatrix * viewMatrix * world;
      }
    `,
    fragmentShader: `
      varying vec3 vWorld;
      uniform vec3 topColor;
      uniform vec3 midColor;
      uniform vec3 botColor;
      void main() {
        float h = normalize(vWorld).y;
        vec3 col = mix(botColor, midColor, smoothstep(-0.05, 0.22, h));
        col = mix(col, topColor, smoothstep(0.18, 0.85, h));
        float sun = pow(max(dot(normalize(vWorld), normalize(vec3(-0.45, 0.22, -0.7))), 0.0), 18.0);
        col += vec3(1.0, 0.72, 0.38) * sun * 0.85;
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  })
  return new THREE.Mesh(geo, mat)
}

function scrapMaterial(color: number, metal = 0.7, rough = 0.5): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, metalness: metal, roughness: rough })
}

function addBarrierRing(group: THREE.Group): void {
  const rust = scrapMaterial(0x6a3c28, 0.65, 0.55)
  const dark = scrapMaterial(0x2c2a28, 0.8, 0.42)
  const count = 28
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2
    const r = ARENA_RADIUS + 1.6
    const wall = new THREE.Mesh(new THREE.BoxGeometry(rand(3.2, 5.4), rand(2.2, 4.2), rand(0.6, 1.1)), i % 3 === 0 ? dark : rust)
    wall.position.set(Math.sin(a) * r, wall.geometry.parameters.height / 2, Math.cos(a) * r)
    wall.rotation.y = a
    wall.castShadow = true
    wall.receiveShadow = true
    group.add(wall)

    if (i % 2 === 0) {
      const spike = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.16, rand(2.4, 3.6), 5), dark)
      spike.position.set(Math.sin(a + 0.08) * (r - 0.4), 1.6, Math.cos(a + 0.08) * (r - 0.4))
      spike.rotation.z = rand(-0.3, 0.3)
      spike.castShadow = true
      group.add(spike)
    }
  }
}

function cloneProp(template: THREE.Object3D): THREE.Object3D {
  const clone = template.clone(true)
  clone.traverse((obj) => {
    const mesh = obj as THREE.Mesh
    if (!mesh.isMesh) return
    mesh.castShadow = false
    mesh.receiveShadow = true
  })
  return clone
}

function placeProp(
  props: ArenaProp[],
  group: THREE.Group,
  template: THREE.Object3D,
  kind: PropKind,
  size: THREE.Vector3,
  x: number,
  z: number,
  yaw: number,
): void {
  const root = cloneProp(template)
  root.position.set(x, 0, z)
  root.rotation.y = yaw
  group.add(root)
  const radius = Math.max(size.x, size.z) * 0.48
  props.push({
    kind,
    root,
    x,
    z,
    radius,
    hp: kind === 'can' ? 1 : kind === 'crate' ? 3 : 4,
    alive: true,
    explosive: kind === 'can',
  })
}

function scatterProps(group: THREE.Group, assets: LoadedAssets, fast = false): ArenaProp[] {
  const props: ArenaProp[] = []
  const spots: Array<{ x: number; z: number }> = []

  const trySpot = (minR: number, maxR: number): { x: number; z: number } | null => {
    for (let i = 0; i < 20; i++) {
      const a = Math.random() * Math.PI * 2
      const r = rand(minR, maxR)
      const x = Math.sin(a) * r
      const z = Math.cos(a) * r
      if (Math.hypot(x, z - 16) < 4) continue
      if (Math.hypot(x, z + 6) < 6) continue
      if (spots.some((s) => Math.hypot(s.x - x, s.z - z) < 3.2)) continue
      spots.push({ x, z })
      return { x, z }
    }
    return null
  }

  for (let i = 0; i < (fast ? 6 : 16); i++) {
    const s = trySpot(34, 41)
    if (!s) continue
    const kind: PropKind = i % 3 === 0 ? 'crate' : 'drum'
    placeProp(props, group, kind === 'crate' ? assets.crate : assets.drum, kind, kind === 'crate' ? assets.sizes.crate : assets.sizes.drum, s.x, s.z, Math.random() * Math.PI)
  }

  const cover: Array<[number, number]> = [
    [14, 8], [-16, 6], [18, -10], [-14, -14], [8, -20], [-22, -4], [22, 12], [-8, 22],
  ]
  cover.forEach(([x, z], i) => {
    placeProp(props, group, i % 2 === 0 ? assets.crate : assets.drum, i % 2 === 0 ? 'crate' : 'drum', i % 2 === 0 ? assets.sizes.crate : assets.sizes.drum, x, z, i * 0.7)
    placeProp(props, group, assets.drum, 'drum', assets.sizes.drum, x + 1.6, z - 1.1, i)
  })

  const cans: Array<[number, number]> = [
    [11, 4], [-12, 3], [15, -6], [-10, -11], [6, -16], [-18, -8], [20, 6], [-4, 18], [9, 14], [-15, 12],
  ]
  cans.forEach(([x, z], i) => {
    placeProp(props, group, assets.can, 'can', assets.sizes.can, x, z, i * 0.9)
    const can = props[props.length - 1]
    const marker = new THREE.Mesh(
      new THREE.RingGeometry(0.28, 0.42, 16),
      new THREE.MeshBasicMaterial({ color: 0xff7a28, transparent: true, opacity: 0.75, side: THREE.DoubleSide, depthWrite: false }),
    )
    marker.rotation.x = -Math.PI / 2
    marker.position.y = 0.04
    can.root.add(marker)
  })

  return props
}

let spriteTex: THREE.CanvasTexture | null = null
function particleSprite(): THREE.CanvasTexture {
  if (spriteTex) return spriteTex
  const canvas = document.createElement('canvas')
  canvas.width = 64
  canvas.height = 64
  const ctx = canvas.getContext('2d')!
  const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 30)
  g.addColorStop(0, 'rgba(255,255,255,1)')
  g.addColorStop(0.45, 'rgba(255,255,255,0.55)')
  g.addColorStop(1, 'rgba(255,255,255,0)')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, 64, 64)
  spriteTex = new THREE.CanvasTexture(canvas)
  return spriteTex
}

function makeParticles(count: number, color: number, size: number, yMin: number, yMax: number, spread: number): THREE.Points {
  const positions = new Float32Array(count * 3)
  for (let i = 0; i < count; i++) {
    positions[i * 3] = rand(-spread, spread)
    positions[i * 3 + 1] = rand(yMin, yMax)
    positions[i * 3 + 2] = rand(-spread, spread)
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  const mat = new THREE.PointsMaterial({
    color,
    size,
    map: particleSprite(),
    transparent: true,
    opacity: 0.75,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  })
  return new THREE.Points(geo, mat)
}

export function buildArena(scene: THREE.Scene, assets: LoadedAssets, shadowSize = 1024, fast = false): ArenaWorld {
  const group = new THREE.Group()
  scene.add(group)

  scene.fog = new THREE.FogExp2(0xdcae88, 0.0072)
  scene.background = new THREE.Color('#d08a58')
  group.add(makeSky())

  const hemi = new THREE.HemisphereLight(0xf2c9a3, 0x4a3c2e, 0.58)
  scene.add(hemi)

  const sun = new THREE.DirectionalLight(0xffb066, 3.15)
  sun.position.set(-34, 11, -26)
  sun.castShadow = !fast
  sun.shadow.mapSize.set(shadowSize, shadowSize)
  sun.shadow.camera.near = 2
  sun.shadow.camera.far = 140
  sun.shadow.camera.left = -50
  sun.shadow.camera.right = 50
  sun.shadow.camera.top = 50
  sun.shadow.camera.bottom = -50
  sun.shadow.bias = -0.00025
  sun.shadow.normalBias = 0.035
  scene.add(sun)

  const fill = new THREE.DirectionalLight(0x8aa0c4, 0.28)
  fill.position.set(18, 10, 22)
  scene.add(fill)

  const bounce = new THREE.HemisphereLight(0xffc090, 0x2a1c14, 0.18)
  scene.add(bounce)

  const ground = new THREE.Mesh(
    new THREE.CircleGeometry(ARENA_RADIUS + 0.4, 80),
    new THREE.MeshStandardMaterial({
      map: assets.ground.map,
      normalMap: assets.ground.normalMap,
      roughnessMap: assets.ground.roughnessMap,
      roughness: 1,
      metalness: 0.04,
      color: 0xc4a07a,
    }),
  )
  ground.rotation.x = -Math.PI / 2
  ground.receiveShadow = true
  group.add(ground)

  const desert = new THREE.Mesh(
    new THREE.RingGeometry(ARENA_RADIUS + 0.2, 120, 64),
    new THREE.MeshStandardMaterial({
      map: assets.ground.map,
      normalMap: assets.ground.normalMap,
      roughnessMap: assets.ground.roughnessMap,
      color: 0x8a6240,
      roughness: 1,
      metalness: 0.02,
    }),
  )
  desert.rotation.x = -Math.PI / 2
  desert.position.y = -0.04
  desert.receiveShadow = true
  group.add(desert)

  const rim = new THREE.Mesh(
    new THREE.TorusGeometry(ARENA_RADIUS, 0.18, 8, 80),
    new THREE.MeshStandardMaterial({ color: 0xc47a3a, emissive: 0x5a2208, roughness: 0.4, metalness: 0.6 }),
  )
  rim.rotation.x = Math.PI / 2
  rim.position.y = 0.05
  group.add(rim)

  addBarrierRing(group)
  const props = scatterProps(group, assets, fast)

  const dust = makeParticles(180, 0xe2c09a, 0.22, 0.4, 8, 50)
  const embers = makeParticles(70, 0xff8a3a, 0.16, 0.6, 10, 42)
  group.add(dust, embers)

  return {
    group,
    props,
    dust,
    embers,
    sun,
    update(dt: number, time: number) {
      const dustPos = dust.geometry.getAttribute('position') as THREE.BufferAttribute
      for (let i = 0; i < dustPos.count; i++) {
        let x = dustPos.getX(i) + Math.sin(time * 0.3 + i) * dt * 0.4
        let y = dustPos.getY(i) + dt * 0.15
        let z = dustPos.getZ(i) + Math.cos(time * 0.25 + i) * dt * 0.3
        if (y > 9) y = 0.4
        if (x > 52) x = -52
        if (x < -52) x = 52
        dustPos.setXYZ(i, x, y, z)
      }
      dustPos.needsUpdate = true

      const emberPos = embers.geometry.getAttribute('position') as THREE.BufferAttribute
      for (let i = 0; i < emberPos.count; i++) {
        let y = emberPos.getY(i) + dt * (0.6 + (i % 5) * 0.08)
        let x = emberPos.getX(i) + Math.sin(time + i) * dt * 0.5
        if (y > 11) y = 0.5
        emberPos.setXYZ(i, x, y, emberPos.getZ(i))
      }
      emberPos.needsUpdate = true
    },
  }
}

export function resetProps(props: ArenaProp[]): void {
  for (const prop of props) {
    prop.alive = true
    prop.hp = prop.kind === 'can' ? 1 : prop.kind === 'crate' ? 3 : 4
    prop.root.visible = true
    prop.root.rotation.z = 0
    prop.root.position.y = 0
  }
}
