import * as THREE from 'three'
import { ARENA_RADIUS, approachAngle, yawFromDir } from './math'
import type { BossHitEvent } from './boss'
import type { VfxWorld } from './vfx'

export type SwarmCue = 'telegraph' | 'summon' | 'volley' | 'laser'

interface Drone {
  root: THREE.Group
  hp: number
  alive: boolean
  fireCd: number
  bob: number
}

export class SwarmBoss {
  readonly root = new THREE.Group()
  readonly id = 'carrier' as const
  readonly displayName = '蜂群主宰 · 荒原母巢'
  readonly stageLabel = '第三战'
  hp = 980
  maxHp = 980
  phase = 1
  alive = true
  yaw = 0
  radius = 3.1
  lastHitCore = false

  private torso = new THREE.Group()
  private core!: THREE.Mesh
  private rings: THREE.Mesh[] = []
  private legs: THREE.Group[] = []
  private bays: THREE.Mesh[] = []
  private coreLight: THREE.PointLight
  private flashMats: Array<{ mat: THREE.MeshStandardMaterial; color: THREE.Color; emissive: THREE.Color; intensity: number }> = []
  private vfx: VfxWorld
  private fast: boolean
  private drones: Drone[] = []
  private state: 'intro' | 'idle' | 'telegraph' | 'attack' | 'recover' | 'dead' = 'intro'
  private timer = 1.3
  private attack: 'radial' | 'triburst' | 'summon' | 'spiral' | 'cross' = 'radial'
  private hitFlash = 0
  private flinch = 0
  private stagger = 0
  private exposed = 0
  private pendingHits: BossHitEvent[] = []
  private cues: SwarmCue[] = []
  private shotClock = 0
  private spiralAngle = 0
  private laserYaw = 0
  private laserMeshes: THREE.Mesh[] = []
  private hover = 0
  private burstLeft = 0

  constructor(vfx: VfxWorld, fast = false) {
    this.vfx = vfx
    this.fast = fast
    this.build()
    this.core = this.torso.getObjectByName('carrier-core') as THREE.Mesh
    this.collectFlashMats()
    this.coreLight = new THREE.PointLight(0x7a6cff, 5.2, 18)
    this.coreLight.position.set(0, 3.4, 1.2)
    this.root.add(this.coreLight)
    const fill = new THREE.PointLight(0x66e8ff, 2.4, 14)
    fill.position.set(0, 4.2, -1.4)
    this.root.add(fill)
    this.root.position.set(0, 0, -4)
  }

  get position(): THREE.Vector3 {
    return this.root.position
  }

  get phaseLabel(): string {
    return this.phase === 1 ? '第一阶段' : '过载狂暴'
  }

  get droneCount(): number {
    return this.drones.filter((d) => d.alive).length
  }

  dispose(): void {
    this.clearDrones()
    for (const mesh of this.laserMeshes) {
      mesh.parent?.remove(mesh)
      mesh.geometry.dispose()
      ;(mesh.material as THREE.Material).dispose()
    }
    this.laserMeshes = []
  }

  reset(): void {
    this.hp = this.maxHp
    this.phase = 1
    this.alive = true
    this.state = 'intro'
    this.timer = 1.3
    this.yaw = 0
    this.hitFlash = 0
    this.stagger = 0
    this.exposed = 0
    this.pendingHits.length = 0
    this.cues.length = 0
    this.clearDrones()
    this.root.position.set(0, 0, -4)
    this.root.rotation.set(0, 0, 0)
    this.root.visible = true
    this.setCoreRage(false)
  }

  coreWorldPosition(target = new THREE.Vector3()): THREE.Vector3 {
    this.core.getWorldPosition(target)
    return target
  }

  isCoreHit(fromX: number, fromZ: number, point?: THREE.Vector3): boolean {
    const core = this.coreWorldPosition()
    const slack = this.exposed > 0 ? 0.7 : 0
    if (point) {
      const planar = Math.hypot(point.x - core.x, point.z - core.z)
      return planar < 1.55 + slack && Math.abs(point.y - core.y) < 2.2
    }
    const dx = fromX - this.position.x
    const dz = fromZ - this.position.z
    const dist = Math.hypot(dx, dz) || 1
    const facing = Math.sin(this.yaw) * (dx / dist) + Math.cos(this.yaw) * (dz / dist)
    const lateral = Math.abs(Math.cos(this.yaw) * dx - Math.sin(this.yaw) * dz)
    return facing > 0.2 && lateral < 1.6 + slack && dist < this.radius + 3.6
  }

  takeDamage(amount: number, core = false): number {
    if (!this.alive) return 0
    const bonus = this.exposed > 0 ? 1.25 : 1
    const dealt = Math.round((core ? amount * 1.55 : amount) * bonus)
    this.lastHitCore = core
    this.hp = Math.max(0, this.hp - dealt)
    this.hitFlash = core ? 0.16 : 0.12
    this.flinch = core ? 0.26 : 0.16
    if (this.phase === 1 && this.hp <= this.maxHp * 0.5) {
      this.phase = 2
      this.setCoreRage(true)
      this.vfx.auraBurst(this.position.clone().setY(3.2), 0xb48cff)
      this.cues.push('telegraph')
    }
    if (this.hp <= 0) {
      this.alive = false
      this.state = 'dead'
      this.timer = 1.6
      this.clearDrones()
      this.hideLasers()
      this.vfx.explosion(this.position.clone().setY(2.6), 6.2)
    }
    return dealt
  }

  consumeHits(): BossHitEvent[] {
    const hits = this.pendingHits
    this.pendingHits = []
    return hits
  }

  consumeCues(): SwarmCue[] {
    const cues = this.cues
    this.cues = []
    return cues
  }

  droneTargets(): Array<{ x: number; y: number; z: number; radius: number; index: number }> {
    const out: Array<{ x: number; y: number; z: number; radius: number; index: number }> = []
    this.drones.forEach((drone, index) => {
      if (!drone.alive) return
      out.push({ x: drone.root.position.x, y: drone.root.position.y, z: drone.root.position.z, radius: 0.85, index })
    })
    return out
  }

  damageDrone(index: number, amount: number): boolean {
    const drone = this.drones[index]
    if (!drone?.alive) return false
    drone.hp -= amount
    drone.root.rotation.z = (Math.random() - 0.5) * 0.4
    if (drone.hp > 0) return false
    drone.alive = false
    drone.root.visible = false
    this.vfx.explosion(drone.root.position.clone(), 2.2)
    this.stagger = 1.15
    this.exposed = 2.4
    this.state = 'recover'
    this.timer = Math.max(this.timer, 0.7)
    return true
  }

  shockwave(x: number, z: number, radius: number): number {
    let killed = 0
    this.drones.forEach((drone, index) => {
      if (!drone.alive) return
      if (Math.hypot(drone.root.position.x - x, drone.root.position.z - z) < radius + 0.8) {
        if (this.damageDrone(index, 99)) killed += 1
      }
    })
    const dx = this.position.x - x
    const dz = this.position.z - z
    const dist = Math.hypot(dx, dz) || 1
    if (dist < radius + this.radius) {
      this.position.x += (dx / dist) * 2.4
      this.position.z += (dz / dist) * 2.4
      this.clampArena()
      this.stagger = Math.max(this.stagger, 0.55)
    }
    return killed
  }

  update(dt: number, playerX: number, playerZ: number, playerY: number): void {
    this.hitFlash = Math.max(0, this.hitFlash - dt)
    this.flinch = Math.max(0, this.flinch - dt)
    this.stagger = Math.max(0, this.stagger - dt)
    this.exposed = Math.max(0, this.exposed - dt)
    this.hover += dt
    this.animate(dt)
    this.updateDrones(dt, playerX, playerZ, playerY)

    if (this.state === 'dead') {
      this.timer -= dt
      this.root.position.y = Math.max(-1.2, this.root.position.y - dt * 1.1)
      this.root.rotation.z += dt * 0.5
      if (this.timer <= 0) this.root.visible = false
      return
    }

    if (this.state === 'intro') {
      this.timer -= dt
      this.face(playerX, playerZ, dt, 3)
      if (this.timer <= 0) {
        this.state = 'idle'
        this.timer = 0.45
      }
      return
    }

    this.face(playerX, playerZ, dt, 3.2)
    if (this.stagger > 0) {
      this.hideLasers()
      return
    }

    if (this.state === 'idle') {
      this.strafe(dt, playerX, playerZ)
      this.timer -= dt
      if (this.timer <= 0) this.beginAttack(playerX, playerZ)
      return
    }

    if (this.state === 'telegraph') {
      this.timer -= dt
      this.torso.rotation.x = -0.12
      if (this.timer <= 0) this.beginExecute()
      return
    }

    if (this.state === 'attack') {
      this.timer -= dt
      this.executeAttack(dt, playerX, playerZ, playerY)
      if (this.timer <= 0) {
        this.state = 'recover'
        this.timer = this.phase === 2 ? 0.42 : 0.7
        this.hideLasers()
        this.torso.rotation.x = 0
      }
      return
    }

    if (this.state === 'recover') {
      this.timer -= dt
      if (this.timer <= 0) {
        this.state = 'idle'
        this.timer = this.phase === 2 ? 0.28 : 0.55
      }
    }
  }

  private beginAttack(playerX: number, playerZ: number): void {
    const pool: Array<typeof this.attack> = this.phase === 2
      ? ['spiral', 'cross', 'summon', 'triburst', 'radial']
      : ['radial', 'triburst', 'summon']
    this.attack = pool[Math.floor(Math.random() * pool.length)]
    if (this.attack === 'summon' && this.droneCount >= (this.phase === 2 ? 5 : 3)) {
      this.attack = this.phase === 2 ? 'spiral' : 'radial'
    }
    this.state = 'telegraph'
    this.cues.push(this.attack === 'summon' ? 'summon' : this.attack === 'cross' ? 'laser' : 'telegraph')
    if (this.attack === 'radial' || this.attack === 'spiral') {
      this.timer = this.phase === 2 ? 0.7 : 0.95
      this.vfx.addDanger(this.position.x, this.position.z, 8.5, this.timer + 0.4, 'ring')
    } else if (this.attack === 'triburst') {
      this.timer = 0.7
      this.vfx.addDanger(playerX, playerZ, 2.4, this.timer + 0.5, 'circle')
    } else if (this.attack === 'summon') {
      this.timer = 0.85
    } else {
      this.timer = 0.8
      this.laserYaw = this.yaw
      this.vfx.addDanger(this.position.x, this.position.z, 16, this.timer + 1.2, 'ring')
    }
  }

  private beginExecute(): void {
    this.state = 'attack'
    this.shotClock = 0
    this.burstLeft = 3
    this.spiralAngle = this.yaw
    if (this.attack === 'radial') this.timer = 0.35
    else if (this.attack === 'triburst') this.timer = 0.7
    else if (this.attack === 'summon') this.timer = 0.4
    else if (this.attack === 'spiral') this.timer = this.phase === 2 ? 1.7 : 1.3
    else this.timer = this.phase === 2 ? 1.45 : 1.15
    if (this.attack === 'summon') this.spawnDrones(this.phase === 2 ? 4 : 3)
    if (this.attack !== 'summon' && this.attack !== 'cross') this.cues.push('volley')
  }

  private executeAttack(dt: number, playerX: number, playerZ: number, playerY: number): void {
    if (this.attack === 'radial') {
      if (this.shotClock <= 0) {
        this.shotClock = 1
        const count = this.fast ? 8 : this.phase === 2 ? 16 : 12
        for (let i = 0; i < count; i++) {
          const a = (i / count) * Math.PI * 2 + this.hover
          const dir = new THREE.Vector3(Math.sin(a), 0.02, Math.cos(a))
          this.vfx.spawnBolt(this.muzzle(), dir, false, this.phase === 2 ? 12 : 10, 0x8a7cff, true)
        }
      }
    } else if (this.attack === 'triburst') {
      this.shotClock -= dt
      if (this.burstLeft > 0 && this.shotClock <= 0) {
        this.shotClock = 0.16
        this.burstLeft -= 1
        const origin = this.muzzle()
        const dir = new THREE.Vector3(playerX - origin.x, playerY + 1.1 - origin.y, playerZ - origin.z)
        this.vfx.spawnBolt(origin, dir, false, 11, 0x66e8ff, true)
        const side = dir.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), 0.16)
        const side2 = dir.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), -0.16)
        this.vfx.spawnBolt(origin, side, false, 9, 0xb48cff, true)
        this.vfx.spawnBolt(origin, side2, false, 9, 0xb48cff, true)
      }
    } else if (this.attack === 'spiral') {
      this.shotClock -= dt
      if (this.shotClock <= 0) {
        this.shotClock = this.fast ? 0.12 : 0.07
        this.spiralAngle += this.phase === 2 ? 0.42 : 0.3
        const arms = this.phase === 2 ? 3 : 2
        for (let i = 0; i < arms; i++) {
          const a = this.spiralAngle + (i * Math.PI * 2) / arms
          this.vfx.spawnBolt(this.muzzle(), new THREE.Vector3(Math.sin(a), 0.01, Math.cos(a)), false, 10, 0xc9a0ff, true)
        }
      }
    } else if (this.attack === 'cross') {
      this.laserYaw += dt * (this.phase === 2 ? 1.15 : 0.8)
      this.drawCross()
      const px = playerX - this.position.x
      const pz = playerZ - this.position.z
      const dist = Math.hypot(px, pz)
      const ang = Math.atan2(px, pz)
      const hitArm = [0, Math.PI / 2, Math.PI, -Math.PI / 2].some((offset) => {
        let diff = ang - (this.laserYaw + offset)
        while (diff > Math.PI) diff -= Math.PI * 2
        while (diff < -Math.PI) diff += Math.PI * 2
        return Math.abs(diff) < 0.14
      })
      if (hitArm && dist < 17 && playerY < 2.5) {
        this.pendingHits.push({ damage: 11 * dt * 8, x: playerX, z: playerZ, radius: 1.15, kind: 'beam' })
      }
    }
  }

  private spawnDrones(count: number): void {
    const room = (this.phase === 2 ? 5 : 3) - this.droneCount
    const n = Math.max(0, Math.min(count, room))
    for (let i = 0; i < n; i++) {
      const root = new THREE.Group()
      const body = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.42, 0),
        new THREE.MeshStandardMaterial({ color: 0x3a3458, metalness: 0.7, roughness: 0.32, emissive: 0x221844, emissiveIntensity: 0.4 }),
      )
      const eye = new THREE.Mesh(
        new THREE.SphereGeometry(0.12, 8, 8),
        new THREE.MeshStandardMaterial({ color: 0x66e8ff, emissive: 0x33c8ff, emissiveIntensity: 2.2 }),
      )
      eye.position.z = 0.28
      const wing = new THREE.Mesh(
        new THREE.BoxGeometry(1.05, 0.06, 0.22),
        new THREE.MeshStandardMaterial({ color: 0x6a5cff, metalness: 0.5, roughness: 0.4 }),
      )
      root.add(body, eye, wing)
      const a = this.yaw + (i - (n - 1) / 2) * 0.7
      root.position.set(this.position.x + Math.sin(a) * 3.2, 2.4, this.position.z + Math.cos(a) * 3.2)
      this.root.parent?.add(root)
      this.drones.push({ root, hp: 36, alive: true, fireCd: 0.6 + i * 0.25, bob: Math.random() * 4 })
    }
    this.vfx.auraBurst(this.position.clone().setY(2.8), 0x66e8ff)
  }

  private updateDrones(dt: number, playerX: number, playerZ: number, playerY: number): void {
    for (const drone of this.drones) {
      if (!drone.alive) continue
      drone.bob += dt * 3
      const dx = playerX - drone.root.position.x
      const dz = playerZ - drone.root.position.z
      const dist = Math.hypot(dx, dz) || 1
      const desired = 6.5
      const speed = this.phase === 2 ? 5.2 : 3.8
      if (dist > desired) {
        drone.root.position.x += (dx / dist) * speed * dt
        drone.root.position.z += (dz / dist) * speed * dt
      } else {
        drone.root.position.x += Math.cos(drone.bob) * 1.4 * dt
        drone.root.position.z += Math.sin(drone.bob) * 1.4 * dt
      }
      drone.root.position.y = 2.15 + Math.sin(drone.bob) * 0.25
      drone.root.rotation.y = yawFromDir(dx, dz)
      drone.fireCd -= dt
      if (drone.fireCd <= 0 && this.alive && this.state !== 'intro') {
        drone.fireCd = this.phase === 2 ? 1.15 : 1.55
        const origin = drone.root.position.clone()
        const dir = new THREE.Vector3(playerX - origin.x, playerY + 1.05 - origin.y, playerZ - origin.z)
        this.vfx.spawnBolt(origin, dir, false, 8, 0x66e8ff, true)
      }
    }
  }

  private clearDrones(): void {
    for (const drone of this.drones) {
      drone.root.parent?.remove(drone.root)
    }
    this.drones = []
  }

  private muzzle(): THREE.Vector3 {
    return new THREE.Vector3(this.position.x, 2.7, this.position.z).add(new THREE.Vector3(Math.sin(this.yaw) * 1.4, 0, Math.cos(this.yaw) * 1.4))
  }

  private drawCross(): void {
    if (this.laserMeshes.length === 0) {
      for (let i = 0; i < 4; i++) {
        const mesh = new THREE.Mesh(
          new THREE.BoxGeometry(0.18, 0.18, 16),
          new THREE.MeshBasicMaterial({ color: 0xb48cff, transparent: true, opacity: 0.8 }),
        )
        this.root.parent?.add(mesh)
        this.laserMeshes.push(mesh)
      }
    }
    this.laserMeshes.forEach((mesh, i) => {
      const yaw = this.laserYaw + i * (Math.PI / 2)
      mesh.visible = true
      mesh.position.set(
        this.position.x + Math.sin(yaw) * 8,
        1.15,
        this.position.z + Math.cos(yaw) * 8,
      )
      mesh.rotation.y = yaw
    })
  }

  private hideLasers(): void {
    for (const mesh of this.laserMeshes) mesh.visible = false
  }

  private strafe(dt: number, playerX: number, playerZ: number): void {
    const dx = playerX - this.position.x
    const dz = playerZ - this.position.z
    const dist = Math.hypot(dx, dz) || 1
    const desired = 11
    if (dist > desired + 1) {
      this.position.x += (dx / dist) * 3.2 * dt
      this.position.z += (dz / dist) * 3.2 * dt
    } else if (dist < desired - 2) {
      this.position.x -= (dx / dist) * 2.6 * dt
      this.position.z -= (dz / dist) * 2.6 * dt
    } else {
      this.position.x += Math.cos(this.yaw) * 2.2 * dt
      this.position.z -= Math.sin(this.yaw) * 2.2 * dt
    }
    this.clampArena()
  }

  private face(x: number, z: number, dt: number, rate: number): void {
    const target = yawFromDir(x - this.position.x, z - this.position.z)
    this.yaw = approachAngle(this.yaw, target, rate * dt)
    this.root.rotation.y = this.yaw
  }

  private clampArena(): void {
    const r = Math.hypot(this.position.x, this.position.z)
    const max = ARENA_RADIUS - 5
    if (r > max) {
      this.position.x *= max / r
      this.position.z *= max / r
    }
  }

  private animate(dt: number): void {
    const bob = Math.sin(this.hover * 2.1) * 0.16
    this.torso.position.y = 2.55 + bob
    this.root.position.y = this.state === 'dead' ? this.root.position.y : 0.15
    this.rings.forEach((ring, i) => {
      ring.rotation.z += dt * (i % 2 === 0 ? 1.4 : -1.8)
      ring.rotation.x += dt * 0.4
    })
    this.legs.forEach((leg, i) => {
      leg.rotation.x = 0.55 + Math.sin(this.hover * 3 + i) * 0.18
    })
    this.bays.forEach((bay, i) => {
      bay.rotation.y = Math.sin(this.hover * 2 + i) * 0.2
    })
    const pulse = 1 + Math.sin(performance.now() * 0.007) * 0.08
    this.core.scale.setScalar((this.phase === 2 || this.exposed > 0 ? 1.2 : 1) * pulse)
    const flash = this.hitFlash > 0 ? 2.3 : 1
    this.coreLight.intensity = (this.phase === 2 ? 6 : 3.6) * flash
    const coreMat = this.core.material as THREE.MeshStandardMaterial
    coreMat.emissiveIntensity = (this.exposed > 0 ? 4.2 : this.phase === 2 ? 3.4 : 2.2) * flash
    const flinchAmt = this.flinch > 0 ? this.flinch / 0.26 : 0
    this.torso.position.z = -flinchAmt * 0.2
    this.applyHitFlash()
  }

  private applyHitFlash(): void {
    const flash = this.hitFlash > 0
    for (const entry of this.flashMats) {
      if (flash) {
        entry.mat.color.copy(entry.color).lerp(new THREE.Color(0xffffff), 0.55)
        entry.mat.emissive.setHex(0x8866ff)
        entry.mat.emissiveIntensity = 0.9
      } else {
        entry.mat.color.copy(entry.color)
        entry.mat.emissive.copy(entry.emissive)
        entry.mat.emissiveIntensity = entry.intensity
      }
    }
  }

  private setCoreRage(rage: boolean): void {
    const mat = this.core.material as THREE.MeshStandardMaterial
    mat.color.set(rage ? 0xff66ee : 0x7ad7ff)
    mat.emissive.set(rage ? 0xff44cc : 0x6644ff)
    this.coreLight.color.set(rage ? 0xff66ee : 0x7a6cff)
  }

  private collectFlashMats(): void {
    this.root.traverse((obj) => {
      const mesh = obj as THREE.Mesh
      if (!mesh.isMesh) return
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
      for (const mat of mats) {
        const std = mat as THREE.MeshStandardMaterial
        if (!std.isMeshStandardMaterial || std === this.core?.material) continue
        this.flashMats.push({
          mat: std,
          color: std.color.clone(),
          emissive: std.emissive.clone(),
          intensity: std.emissiveIntensity,
        })
      }
    })
  }

  private build(): void {
    const armor = new THREE.MeshStandardMaterial({ color: 0x4a4468, metalness: 0.72, roughness: 0.34 })
    const dark = new THREE.MeshStandardMaterial({ color: 0x221c33, metalness: 0.6, roughness: 0.42 })
    const glow = new THREE.MeshStandardMaterial({ color: 0x66e8ff, emissive: 0x33aaff, emissiveIntensity: 1.8, metalness: 0.3, roughness: 0.28 })
    const coreMat = new THREE.MeshStandardMaterial({ color: 0x7ad7ff, emissive: 0x6644ff, emissiveIntensity: 2.2, metalness: 0.2, roughness: 0.22 })

    this.root.add(this.torso)
    const hull = new THREE.Mesh(new THREE.CylinderGeometry(1.35, 1.7, 1.5, 8), armor)
    hull.rotation.y = Math.PI / 8
    this.torso.add(hull)
    const dome = new THREE.Mesh(new THREE.SphereGeometry(1.05, 16, 12, 0, Math.PI * 2, 0, Math.PI / 2), dark)
    dome.position.y = 0.7
    this.torso.add(dome)

    const core = new THREE.Mesh(new THREE.SphereGeometry(0.46, 16, 12), coreMat)
    core.name = 'carrier-core'
    core.position.set(0, 0.05, 1.35)
    this.torso.add(core)
    const cage = new THREE.Mesh(new THREE.TorusGeometry(0.62, 0.05, 8, 18), glow)
    cage.position.copy(core.position)
    this.torso.add(cage)

    for (let i = 0; i < 3; i++) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(1.7 + i * 0.38, 0.045, 8, 28), i === 1 ? glow : dark)
      ring.rotation.x = Math.PI / 2 + i * 0.35
      this.torso.add(ring)
      this.rings.push(ring)
    }

    for (const side of [-1, 1]) {
      const bay = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.45, 1.1), dark)
      bay.position.set(side * 1.7, -0.15, 0.1)
      this.torso.add(bay)
      this.bays.push(bay)
      const slit = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.12, 0.7), glow)
      slit.position.set(side * 2.05, -0.15, 0.2)
      this.torso.add(slit)
    }

    for (let i = 0; i < 6; i++) {
      const leg = new THREE.Group()
      const a = (i / 6) * Math.PI * 2
      leg.position.set(Math.sin(a) * 1.15, -0.55, Math.cos(a) * 1.15)
      const upper = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.12, 1.3, 6), armor)
      upper.position.y = -0.55
      const foot = new THREE.Mesh(new THREE.ConeGeometry(0.12, 0.4, 5), dark)
      foot.position.y = -1.25
      leg.add(upper, foot)
      leg.rotation.z = Math.sin(a) * 0.45
      leg.rotation.x = Math.cos(a) * 0.35
      this.torso.add(leg)
      this.legs.push(leg)
    }

    const belly = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 0.9, 0.4, 8), glow)
    belly.position.y = -0.85
    this.torso.add(belly)
    this.torso.position.y = 2.55
  }
}
