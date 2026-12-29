import * as THREE from 'three'
import { makeArmorTexture, makeCrackTexture, makeHazardTexture, makeRustTexture } from './bossTextures'
import { ARENA_RADIUS, approachAngle, clamp, rand, yawFromDir } from './math'
import type { SurfaceMaps } from './assets'
import type { VfxWorld } from './vfx'

export type BossId = 'crusher' | 'reaper'
export type BossAttack = 'slam' | 'artillery' | 'charge' | 'laser' | 'swipe' | 'leap'

export interface BossHitEvent {
  damage: number
  x: number
  z: number
  radius: number
  kind: 'melee' | 'blast' | 'beam'
}

interface Limb {
  mesh: THREE.Object3D
}

export class Boss {
  readonly root = new THREE.Group()
  readonly id: BossId
  readonly displayName: string
  readonly stageLabel: string
  hp: number
  maxHp: number
  phase = 1
  alive = true
  yaw = 0
  radius = 2.8

  private torso = new THREE.Group()
  private head = new THREE.Group()
  private core!: THREE.Mesh
  private leftArm = new THREE.Group()
  private rightArm = new THREE.Group()
  private leftLeg = new THREE.Group()
  private rightLeg = new THREE.Group()
  private hammer = new THREE.Group()
  private pod = new THREE.Group()
  private thrusters: THREE.Mesh[] = []
  private coreLight: THREE.PointLight
  private flashMats: Array<{ mat: THREE.MeshStandardMaterial; emissive: THREE.Color; intensity: number }> = []
  private flinch = 0
  lastHitCore = false
  private vfx: VfxWorld

  private state: 'intro' | 'idle' | 'telegraph' | 'attack' | 'recover' | 'dead' = 'intro'
  private timer = 1.2
  private attack: BossAttack = 'slam'
  private walk = 0
  private hitFlash = 0
  private chargeDir = new THREE.Vector3()
  private laserYaw = 0
  private slamFired = false
  private artilleryLeft = 0
  private pendingHits: BossHitEvent[] = []
  private targetX = 0
  private targetZ = 0
  private leapFrom = new THREE.Vector3()
  private leapTo = new THREE.Vector3()
  private introDone = false
  private metalMaps: SurfaceMaps | null

  constructor(id: BossId, vfx: VfxWorld, metalMaps: SurfaceMaps | null = null) {
    this.id = id
    this.vfx = vfx
    this.metalMaps = metalMaps
    this.displayName = id === 'crusher' ? '铁锈重锤手' : '辐射收割者'
    this.stageLabel = id === 'crusher' ? '第一战' : '第二战'
    this.maxHp = id === 'crusher' ? 640 : 860
    this.hp = this.maxHp
    this.build()
    this.collectFlashMats()
    this.coreLight = new THREE.PointLight(id === 'crusher' ? 0xff7a32 : 0x66ff99, 4.5, 18)
    this.coreLight.position.set(0, 4.2, 0.4)
    this.root.add(this.coreLight)
    const fill = new THREE.PointLight(id === 'crusher' ? 0xffc090 : 0xa8ffc0, 3.2, 14)
    fill.position.set(0, 4.6, 2.4)
    this.root.add(fill)
    this.root.scale.setScalar(this.id === 'reaper' ? 1.28 : 1.22)
    this.root.position.set(0, 0, -3)
  }

  get position(): THREE.Vector3 {
    return this.root.position
  }

  get phaseLabel(): string {
    return this.phase === 1 ? '第一阶段' : '过载狂暴'
  }

  dispose(): void {
    if (this.laserMesh) {
      this.laserMesh.parent?.remove(this.laserMesh)
      this.laserMesh.geometry.dispose()
      ;(this.laserMesh.material as THREE.Material).dispose()
      this.laserMesh = null
    }
  }

  reset(): void {
    this.hp = this.maxHp
    this.phase = 1
    this.alive = true
    this.state = 'intro'
    this.timer = 1.4
    this.yaw = 0
    this.hitFlash = 0
    this.flinch = 0
    this.lastHitCore = false
    this.pendingHits.length = 0
    this.introDone = false
    this.root.scale.setScalar(this.id === 'reaper' ? 1.28 : 1.22)
    this.root.position.set(0, 0, -3)
    this.root.rotation.set(0, 0, 0)
    this.root.visible = true
    this.setCoreColor(false)
  }

  coreWorldPosition(target = new THREE.Vector3()): THREE.Vector3 {
    this.core.getWorldPosition(target)
    return target
  }

  isCoreHit(fromX: number, fromZ: number, point?: THREE.Vector3): boolean {
    const core = this.coreWorldPosition()
    if (point) {
      const planar = Math.hypot(point.x - core.x, point.z - core.z)
      return planar < 1.45 && Math.abs(point.y - core.y) < 2.4
    }
    const dx = fromX - this.position.x
    const dz = fromZ - this.position.z
    const dist = Math.hypot(dx, dz) || 1
    const facing = Math.sin(this.yaw) * (dx / dist) + Math.cos(this.yaw) * (dz / dist)
    const lateral = Math.abs(Math.cos(this.yaw) * dx - Math.sin(this.yaw) * dz)
    return facing > 0.35 && lateral < 1.35 && dist < this.radius + 3.4
  }

  takeDamage(amount: number, core = false): number {
    if (!this.alive) return 0
    const dealt = core ? Math.round(amount * 1.55) : amount
    this.lastHitCore = core
    this.hp = Math.max(0, this.hp - dealt)
    this.hitFlash = core ? 0.12 : 0.08
    this.flinch = core ? 0.28 : 0.18
    if (this.phase === 1 && this.hp <= this.maxHp * 0.5) {
      this.phase = 2
      this.setCoreColor(true)
      this.vfx.auraBurst(this.position.clone().setY(3.5), this.id === 'crusher' ? 0xff4422 : 0x66ff88)
    }
    if (this.hp <= 0) {
      this.alive = false
      this.state = 'dead'
      this.timer = 1.6
      this.vfx.explosion(this.position.clone().setY(2.5), 6)
    }
    return dealt
  }

  consumeHits(): BossHitEvent[] {
    const hits = this.pendingHits
    this.pendingHits = []
    return hits
  }

  update(dt: number, playerX: number, playerZ: number, playerY: number): void {
    this.targetX = playerX
    this.targetZ = playerZ
    this.hitFlash = Math.max(0, this.hitFlash - dt)
    this.flinch = Math.max(0, this.flinch - dt)
    this.animateIdle(dt)

    if (this.state === 'dead') {
      this.timer -= dt
      this.root.rotation.z += dt * 0.4
      this.root.position.y = Math.max(-1.5, this.root.position.y - dt * 0.8)
      if (this.timer <= 0) this.root.visible = false
      return
    }

    if (this.state === 'intro') {
      this.timer -= dt
      this.face(playerX, playerZ, dt, 3)
      if (this.timer <= 0) {
        this.state = 'idle'
        this.timer = 0.6
        this.introDone = true
      }
      return
    }

    this.face(playerX, playerZ, dt, this.attack === 'charge' && this.state === 'attack' ? 1 : 4)

    if (this.state === 'idle') {
      this.approach(dt, playerX, playerZ)
      this.timer -= dt
      if (this.timer <= 0) this.beginAttack(playerX, playerZ)
      return
    }

    if (this.state === 'telegraph') {
      this.timer -= dt
      this.poseTelegraph(dt)
      if (this.timer <= 0) this.beginExecute()
      return
    }

    if (this.state === 'attack') {
      this.timer -= dt
      this.executeAttack(dt, playerX, playerZ, playerY)
      if (this.timer <= 0) {
        this.state = 'recover'
        this.timer = this.phase === 2 ? 0.55 : 0.85
        this.resetPose()
      }
      return
    }

    if (this.state === 'recover') {
      this.timer -= dt
      if (this.timer <= 0) {
        this.state = 'idle'
        this.timer = this.phase === 2 ? 0.35 : 0.7
      }
    }
  }

  private beginAttack(playerX: number, playerZ: number): void {
    const dist = Math.hypot(playerX - this.position.x, playerZ - this.position.z)
    const pool: BossAttack[] = this.id === 'crusher'
      ? ['slam', 'artillery', 'charge', 'swipe']
      : ['leap', 'artillery', 'charge', 'laser', 'swipe']
    if (this.phase === 2 && !pool.includes('laser')) pool.push('laser')
    if (dist < 6 && this.id === 'crusher') this.attack = Math.random() < 0.55 ? 'slam' : 'swipe'
    else this.attack = pool[Math.floor(Math.random() * pool.length)]

    this.state = 'telegraph'
    this.slamFired = false

    if (this.attack === 'slam') {
      this.timer = this.phase === 2 ? 0.85 : 1.1
      this.vfx.addDanger(this.position.x, this.position.z, 7.5, this.timer + 0.15, 'ring')
    } else if (this.attack === 'artillery') {
      this.timer = 1.15
      this.artilleryLeft = this.phase === 2 ? 6 : 4
      for (let i = 0; i < this.artilleryLeft; i++) {
        const x = clamp(playerX + rand(-8, 8), -38, 38)
        const z = clamp(playerZ + rand(-8, 8), -38, 38)
        this.vfx.addDanger(x, z, 3.2, 1.35 + i * 0.12, 'circle')
      }
    } else if (this.attack === 'charge') {
      this.timer = this.phase === 2 ? 0.7 : 0.95
      const dx = playerX - this.position.x
      const dz = playerZ - this.position.z
      const len = Math.hypot(dx, dz) || 1
      this.chargeDir.set(dx / len, 0, dz / len)
      this.vfx.addDanger(this.position.x + this.chargeDir.x * 10, this.position.z + this.chargeDir.z * 10, 3.4, this.timer + 0.7, 'circle')
    } else if (this.attack === 'laser') {
      this.timer = 0.9
      this.laserYaw = this.yaw - 0.9
      this.vfx.addDanger(this.position.x, this.position.z, 16, this.timer + 1.3, 'ring')
    } else if (this.attack === 'leap') {
      this.timer = 0.8
      this.leapTo.set(playerX, 0, playerZ)
      this.vfx.addDanger(playerX, playerZ, 4.2, this.timer + 0.45, 'circle')
    } else {
      this.timer = 0.55
      this.vfx.addDanger(this.position.x, this.position.z, 5.2, this.timer + 0.2, 'circle')
    }
  }

  private beginExecute(): void {
    this.state = 'attack'
    if (this.attack === 'slam') this.timer = 0.45
    else if (this.attack === 'artillery') this.timer = 1.3
    else if (this.attack === 'charge') this.timer = this.phase === 2 ? 0.85 : 1.05
    else if (this.attack === 'laser') this.timer = this.phase === 2 ? 1.5 : 1.2
    else if (this.attack === 'leap') {
      this.timer = 0.55
      this.leapFrom.copy(this.position)
    } else this.timer = 0.28
  }

  private executeAttack(dt: number, playerX: number, playerZ: number, playerY: number): void {
    if (this.attack === 'slam') {
      this.rightArm.rotation.x = -1.6 + (0.45 - this.timer) * 4
      if (!this.slamFired && this.timer < 0.18) {
        this.slamFired = true
        this.vfx.explosion(this.position.clone().setY(0.2), 5)
        this.pendingHits.push({ damage: this.phase === 2 ? 22 : 18, x: this.position.x, z: this.position.z, radius: 7.2, kind: 'blast' })
      }
    } else if (this.attack === 'artillery') {
      this.pod.rotation.x = -0.6
      if (this.artilleryLeft > 0 && this.timer < 1.3 - (4 - this.artilleryLeft) * 0.18) {
        const zone = this.vfx.dangers.find((d) => d.kind === 'circle' && d.life > 0.2)
        const x = zone?.x ?? playerX
        const z = zone?.z ?? playerZ
        this.vfx.spawnBolt(new THREE.Vector3(this.position.x, 6.4, this.position.z), new THREE.Vector3(x - this.position.x, -4, z - this.position.z), false, 14, this.id === 'reaper' ? 0x88ff66 : 0xff8844)
        this.artilleryLeft -= 1
      }
      for (let i = this.vfx.projectiles.length - 1; i >= 0; i--) {
        const p = this.vfx.projectiles[i]
        if (p.fromPlayer) continue
        if (p.mesh.position.y <= 0.4) {
          const hx = p.mesh.position.x
          const hz = p.mesh.position.z
          this.vfx.explosion(new THREE.Vector3(hx, 0.2, hz), 3.2)
          this.pendingHits.push({ damage: 16, x: hx, z: hz, radius: 3.3, kind: 'blast' })
          this.vfx.removeProjectile(i)
        }
      }
    } else if (this.attack === 'charge') {
      const speed = this.phase === 2 ? 22 : 17
      this.position.x += this.chargeDir.x * speed * dt
      this.position.z += this.chargeDir.z * speed * dt
      this.clampArena()
      this.yaw = yawFromDir(this.chargeDir.x, this.chargeDir.z)
      this.thrusters.forEach((t) => { (t.material as THREE.MeshStandardMaterial).emissiveIntensity = 3 })
      if (Math.hypot(playerX - this.position.x, playerZ - this.position.z) < 3.4) {
        this.pendingHits.push({ damage: 20, x: this.position.x, z: this.position.z, radius: 3.4, kind: 'melee' })
      }
      if (Math.random() < 0.4) this.vfx.sparks(this.position.clone().setY(0.4), 0xff6622, 2)
    } else if (this.attack === 'laser') {
      this.laserYaw += dt * (this.phase === 2 ? 1.7 : 1.25)
      const reach = 18
      const lx = this.position.x + Math.sin(this.laserYaw) * reach * 0.5
      const lz = this.position.z + Math.cos(this.laserYaw) * reach * 0.5
      this.drawLaser(lx, lz)
      const px = playerX - this.position.x
      const pz = playerZ - this.position.z
      const ang = Math.atan2(px, pz)
      let diff = ang - this.laserYaw
      while (diff > Math.PI) diff -= Math.PI * 2
      while (diff < -Math.PI) diff += Math.PI * 2
      const dist = Math.hypot(px, pz)
      if (Math.abs(diff) < 0.16 && dist < reach && playerY < 2.4) {
        this.pendingHits.push({ damage: 10 * dt * 8, x: playerX, z: playerZ, radius: 1.2, kind: 'beam' })
      }
    } else if (this.attack === 'leap') {
      const t = 1 - this.timer / 0.55
      this.position.lerpVectors(this.leapFrom, this.leapTo, t)
      this.position.y = Math.sin(t * Math.PI) * 4.5
      if (this.timer < 0.08 && !this.slamFired) {
        this.slamFired = true
        this.position.y = 0
        this.vfx.explosion(this.position.clone().setY(0.2), 4)
        this.pendingHits.push({ damage: 18, x: this.position.x, z: this.position.z, radius: 4.4, kind: 'blast' })
      }
    } else if (this.attack === 'swipe') {
      this.leftArm.rotation.y = -1.2 + (0.28 - this.timer) * 8
      if (!this.slamFired && this.timer < 0.12) {
        this.slamFired = true
        this.pendingHits.push({ damage: 14, x: this.position.x + Math.sin(this.yaw) * 3, z: this.position.z + Math.cos(this.yaw) * 3, radius: 4.2, kind: 'melee' })
        this.vfx.slashArc(this.position.clone(), this.yaw, 4.2, this.id === 'reaper' ? 0x88ff88 : 0xff8844)
      }
    }
  }

  private laserMesh: THREE.Mesh | null = null

  private drawLaser(x: number, z: number): void {
    if (!this.laserMesh) {
      this.laserMesh = new THREE.Mesh(
        new THREE.CylinderGeometry(0.12, 0.18, 1, 8),
        new THREE.MeshBasicMaterial({ color: this.id === 'reaper' ? 0x66ff88 : 0xff5533, transparent: true, opacity: 0.85 }),
      )
      this.root.parent?.add(this.laserMesh)
    }
    const from = new THREE.Vector3(this.position.x, 4.4, this.position.z)
    const to = new THREE.Vector3(x, 1.1, z)
    const mid = from.clone().add(to).multiplyScalar(0.5)
    const len = from.distanceTo(to)
    this.laserMesh.position.copy(mid)
    this.laserMesh.scale.set(1, len, 1)
    this.laserMesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), to.clone().sub(from).normalize())
    this.laserMesh.visible = this.state === 'attack' && this.attack === 'laser'
  }

  private poseTelegraph(dt: number): void {
    if (this.attack === 'slam' || this.attack === 'swipe') {
      this.rightArm.rotation.x = approachAngle(this.rightArm.rotation.x, -2.2, 4 * dt)
      this.torso.rotation.x = -0.12
    } else if (this.attack === 'charge' || this.attack === 'leap') {
      this.torso.position.y = 3.3
      this.leftLeg.rotation.x = 0.4
      this.rightLeg.rotation.x = 0.4
      this.thrusters.forEach((t) => { (t.material as THREE.MeshStandardMaterial).emissiveIntensity = 2.4 })
    } else if (this.attack === 'artillery') {
      this.pod.rotation.x = -0.8
      this.head.rotation.x = -0.2
    } else if (this.attack === 'laser') {
      this.head.rotation.x = 0.15
      this.core.scale.setScalar(1.15 + Math.sin(performance.now() * 0.02) * 0.08)
    }
  }

  private resetPose(): void {
    this.torso.position.y = 3.6
    this.torso.position.z = 0
    this.torso.rotation.x = 0
    this.leftLeg.rotation.x = 0
    this.rightLeg.rotation.x = 0
    this.pod.rotation.x = 0
    this.thrusters.forEach((t) => { (t.material as THREE.MeshStandardMaterial).emissiveIntensity = 0.8 })
    if (this.laserMesh) this.laserMesh.visible = false
    this.position.y = 0
  }

  private approach(dt: number, playerX: number, playerZ: number): void {
    const dx = playerX - this.position.x
    const dz = playerZ - this.position.z
    const dist = Math.hypot(dx, dz)
    const desired = this.id === 'reaper' ? 9 : 7
    if (dist > desired + 0.6) {
      const speed = this.phase === 2 ? 4.6 : 3.4
      this.position.x += (dx / dist) * speed * dt
      this.position.z += (dz / dist) * speed * dt
      this.walk += dt * 6
    } else if (dist < desired - 1.5) {
      this.position.x -= (dx / dist) * 2.4 * dt
      this.position.z -= (dz / dist) * 2.4 * dt
    } else {
      this.position.x += Math.cos(this.yaw) * 1.6 * dt
      this.position.z -= Math.sin(this.yaw) * 1.6 * dt
      this.walk += dt * 4
    }
    this.clampArena()
  }

  private face(x: number, z: number, dt: number, rate: number): void {
    if (this.attack === 'charge' && this.state === 'attack') return
    const target = yawFromDir(x - this.position.x, z - this.position.z)
    this.yaw = approachAngle(this.yaw, target, rate * dt)
    this.root.rotation.y = this.yaw
  }

  private clampArena(): void {
    const r = Math.hypot(this.position.x, this.position.z)
    const max = ARENA_RADIUS - 4
    if (r > max) {
      this.position.x *= max / r
      this.position.z *= max / r
    }
  }

  private animateIdle(dt: number): void {
    const bob = Math.sin(this.walk) * 0.08
    this.torso.position.y += ((this.state === 'telegraph' && (this.attack === 'charge' || this.attack === 'leap') ? 3.25 : 3.6) + bob - this.torso.position.y) * Math.min(1, 8 * dt)
    if (this.state === 'idle' || this.state === 'intro') {
      this.leftLeg.rotation.x = Math.sin(this.walk) * 0.28
      this.rightLeg.rotation.x = Math.sin(this.walk + Math.PI) * 0.28
      this.leftArm.rotation.x = Math.sin(this.walk + Math.PI) * 0.18
      if (this.attack !== 'slam') this.rightArm.rotation.x = Math.sin(this.walk) * 0.12
    }
    this.core.rotation.y += dt * 1.4
    const pulse = 1 + Math.sin(performance.now() * 0.006) * 0.08
    this.core.scale.setScalar((this.phase === 2 ? 1.18 : 1) * pulse)
    const flash = this.hitFlash > 0 ? 2.4 : 1
    this.coreLight.intensity = (this.phase === 2 ? 5 : 3.2) * flash
    const coreMat = this.core.material as THREE.MeshStandardMaterial
    coreMat.emissiveIntensity = (this.phase === 2 ? 3.4 : 2.1) * flash
    this.applyHitFlash()
    const flinchAmt = this.flinch > 0 ? this.flinch / 0.28 : 0
    this.torso.rotation.x = flinchAmt * 0.28
    this.torso.position.z = -flinchAmt * 0.22
  }

  private collectFlashMats(): void {
    this.flashMats.length = 0
    this.root.traverse((obj) => {
      const mesh = obj as THREE.Mesh
      if (!mesh.isMesh) return
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
      for (const mat of mats) {
        const std = mat as THREE.MeshStandardMaterial
        if (!std.isMeshStandardMaterial) continue
        if (mesh === this.core) continue
        this.flashMats.push({
          mat: std,
          emissive: std.emissive.clone(),
          intensity: std.emissiveIntensity,
        })
      }
    })
  }

  private applyHitFlash(): void {
    const on = this.hitFlash > 0
    for (const entry of this.flashMats) {
      if (on) {
        entry.mat.emissive.setHex(this.lastHitCore ? 0xffe2a0 : 0xffffff)
        entry.mat.emissiveIntensity = Math.max(entry.intensity, this.lastHitCore ? 0.7 : 0.35)
      } else {
        entry.mat.emissive.copy(entry.emissive)
        entry.mat.emissiveIntensity = entry.intensity
      }
    }
  }

  private setCoreColor(rage: boolean): void {
    const mat = this.core.material as THREE.MeshStandardMaterial
    if (this.id === 'crusher') {
      mat.color.set(rage ? 0xff3318 : 0xff8a32)
      mat.emissive.set(rage ? 0xff2208 : 0xff6a18)
      this.coreLight.color.set(rage ? 0xff4422 : 0xff7a32)
    } else {
      mat.color.set(rage ? 0xffee66 : 0x66ff99)
      mat.emissive.set(rage ? 0xffcc33 : 0x33ff77)
      this.coreLight.color.set(rage ? 0xffee66 : 0x66ff99)
    }
  }

  private addPlate(parent: THREE.Object3D, mat: THREE.Material, w: number, h: number, d: number, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0): THREE.Mesh {
    const plate = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat)
    plate.position.set(x, y, z)
    plate.rotation.set(rx, ry, rz)
    plate.castShadow = true
    parent.add(plate)
    return plate
  }

  private addCrack(parent: THREE.Object3D, mat: THREE.Material, w: number, h: number, x: number, y: number, z: number): void {
    const crack = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat)
    crack.position.set(x, y, z)
    parent.add(crack)
  }

  private build(): void {
    const kind = this.id
    const rustMap = makeRustTexture(kind)
    const armorMap = makeArmorTexture(kind)
    const crackMap = makeCrackTexture(kind)
    const hazardMap = makeHazardTexture()
    const rust = new THREE.MeshStandardMaterial({
      map: this.metalMaps?.map ?? rustMap,
      normalMap: this.metalMaps?.normalMap,
      roughnessMap: this.metalMaps?.roughnessMap,
      color: kind === 'crusher' ? 0xffd2a8 : 0xd4f0c8,
      metalness: 0.62,
      roughness: 0.52,
    })
    const armor = new THREE.MeshStandardMaterial({
      map: this.metalMaps?.map ?? armorMap,
      normalMap: this.metalMaps?.normalMap,
      roughnessMap: this.metalMaps?.roughnessMap,
      color: kind === 'crusher' ? 0xffc49a : 0xc8e0c0,
      metalness: 0.7,
      roughness: 0.4,
    })
    const dark = new THREE.MeshStandardMaterial({ color: kind === 'crusher' ? 0x5a534c : 0x3a443c, metalness: 0.62, roughness: 0.42 })
    const hazard = new THREE.MeshStandardMaterial({
      color: kind === 'crusher' ? 0xc9a227 : 0xd6e86a,
      metalness: 0.4,
      roughness: 0.45,
    })
    if (kind === 'reaper') hazard.map = hazardMap
    const crackMat = new THREE.MeshStandardMaterial({
      map: crackMap,
      emissiveMap: crackMap,
      color: 0x000000,
      emissive: kind === 'crusher' ? 0xff6a22 : 0x55ff88,
      emissiveIntensity: 1.8,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
      metalness: 0.1,
      roughness: 0.4,
    })
    const coreMat = new THREE.MeshStandardMaterial({
      color: kind === 'crusher' ? 0xff8a32 : 0x66ff99,
      emissive: kind === 'crusher' ? 0xff6a18 : 0x33ff77,
      emissiveIntensity: 2.1,
      metalness: 0.2,
      roughness: 0.3,
    })
    const glow = new THREE.MeshStandardMaterial({
      color: kind === 'crusher' ? 0xffc078 : 0xa8ffc0,
      emissive: kind === 'crusher' ? 0xff6a18 : 0x44ff88,
      emissiveIntensity: 2.4,
      metalness: 0.2,
      roughness: 0.25,
    })

    const bulk = kind === 'crusher' ? 1.18 : 0.92
    const pelvis = new THREE.Mesh(new THREE.BoxGeometry(2.4 * bulk, 0.78, 1.55 * bulk), dark)
    pelvis.position.y = 2.5
    pelvis.castShadow = true
    this.root.add(pelvis)
    this.addPlate(this.root, armor, 2.7 * bulk, 0.28, 1.7 * bulk, 0, 2.82, 0.05)

    this.leftLeg = this.makeLeg(rust, armor, dark, kind === 'crusher' ? -0.82 : -0.62, kind === 'crusher')
    this.rightLeg = this.makeLeg(rust, armor, dark, kind === 'crusher' ? 0.82 : 0.62, kind === 'crusher')
    this.root.add(this.leftLeg, this.rightLeg)

    this.torso.position.y = 3.6
    const chestW = kind === 'crusher' ? 3.35 : 2.35
    const chestH = kind === 'crusher' ? 2.45 : 2.55
    const chestD = kind === 'crusher' ? 2.05 : 1.35
    const chest = new THREE.Mesh(new THREE.BoxGeometry(chestW, chestH, chestD), rust)
    chest.castShadow = true
    this.torso.add(chest)

    if (kind === 'crusher') {
      this.addPlate(this.torso, armor, 3.55, 0.55, 2.2, 0, 0.95, 0.08)
      this.addPlate(this.torso, armor, 1.35, 1.7, 0.28, -1.15, 0.05, 1.05, 0.08, 0.18, 0)
      this.addPlate(this.torso, armor, 1.35, 1.7, 0.28, 1.15, 0.05, 1.05, 0.08, -0.18, 0)
      this.addPlate(this.torso, armor, 3.1, 0.42, 0.32, 0, -0.85, 1.08)
      this.addPlate(this.torso, dark, 3.6, 0.7, 0.55, 0, 0.15, -1.15)
      this.addPlate(this.torso, armor, 1.45, 1.35, 0.95, -2.05, 0.95, 0, 0, 0, 0.28)
      this.addPlate(this.torso, armor, 1.45, 1.35, 0.95, 2.05, 0.95, 0, 0, 0, -0.28)
      this.addPlate(this.torso, armor, 3.8, 0.7, 2.35, 0, 0.35, 0.12)
    } else {
      this.addPlate(this.torso, armor, 2.15, 0.38, 1.45, 0, 1.05, 0.04)
      this.addPlate(this.torso, hazard, 0.28, 2.1, 1.4, -1.15, 0, 0.02)
      this.addPlate(this.torso, hazard, 0.28, 2.1, 1.4, 1.15, 0, 0.02)
      this.addPlate(this.torso, armor, 1.7, 1.5, 0.22, 0, -0.15, 0.78)
      this.addPlate(this.torso, dark, 0.9, 2.2, 0.7, 0, 0.1, -0.85)
    }

    this.addCrack(this.torso, crackMat, chestW * 0.72, chestH * 0.7, 0, 0.05, chestD * 0.51)
    this.addCrack(this.torso, crackMat, chestD * 0.7, chestH * 0.55, chestW * 0.51, 0.1, 0)
    const crackSide = this.torso.children[this.torso.children.length - 1]
    crackSide.rotation.y = Math.PI / 2

    const coreR = kind === 'crusher' ? 0.58 : 0.5
    this.core = new THREE.Mesh(new THREE.SphereGeometry(coreR, 18, 14), coreMat)
    this.core.position.set(0, 0.12, chestD * 0.52)
    this.torso.add(this.core)
    const coreRing = new THREE.Mesh(new THREE.TorusGeometry(coreR + 0.16, 0.06, 8, 20), glow)
    coreRing.position.copy(this.core.position)
    this.torso.add(coreRing)
    const coreCage = new THREE.Mesh(new THREE.TorusGeometry(coreR + 0.28, 0.045, 8, 18), dark)
    coreCage.position.copy(this.core.position)
    coreCage.rotation.x = 0.4
    this.torso.add(coreCage)

    const plate = new THREE.Mesh(new THREE.BoxGeometry(kind === 'crusher' ? 1.9 : 1.4, 0.18, 0.2), hazard)
    plate.position.set(0, 0.95, chestD * 0.52)
    this.torso.add(plate)

    this.head.position.set(0, kind === 'crusher' ? 1.62 : 1.78, 0.12)
    if (kind === 'crusher') {
      const skull = new THREE.Mesh(new THREE.BoxGeometry(1.35, 0.95, 1.15), dark)
      skull.castShadow = true
      const brow = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.22, 0.4), armor)
      brow.position.set(0, 0.38, 0.4)
      const jaw = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.28, 0.7), rust)
      jaw.position.set(0, -0.48, 0.2)
      this.head.add(skull, brow, jaw)
    } else {
      const hood = new THREE.Mesh(new THREE.ConeGeometry(0.72, 1.15, 6), armor)
      hood.position.y = 0.35
      hood.castShadow = true
      const skull = new THREE.Mesh(new THREE.BoxGeometry(0.85, 0.7, 0.9), dark)
      skull.castShadow = true
      this.head.add(hood, skull)
    }
    const eye = new THREE.Mesh(new THREE.BoxGeometry(kind === 'crusher' ? 0.85 : 0.62, 0.12, 0.12), new THREE.MeshStandardMaterial({
      color: 0xffeeaa,
      emissive: kind === 'crusher' ? 0xff6622 : 0x66ffaa,
      emissiveIntensity: 2.5,
    }))
    eye.position.set(0, 0.05, kind === 'crusher' ? 0.58 : 0.48)
    this.head.add(eye)
    this.torso.add(this.head)

    this.leftArm = this.makeArm(rust, armor, dark, kind === 'crusher' ? -2.05 : -1.55, false, kind)
    this.rightArm = this.makeArm(rust, armor, dark, kind === 'crusher' ? 2.05 : 1.55, true, kind)
    this.torso.add(this.leftArm, this.rightArm)

    this.pod.position.set(kind === 'reaper' ? -1.15 : 1.45, 1.15, -0.2)
    const podBody = new THREE.Mesh(new THREE.BoxGeometry(kind === 'reaper' ? 0.7 : 1.05, 0.7, 1.3), dark)
    const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.18, 0.8, 8), rust)
    tube.rotation.x = Math.PI / 2
    tube.position.z = 0.8
    this.pod.add(podBody, tube)
    this.torso.add(this.pod)

    if (kind === 'reaper') {
      const pack = new THREE.Group()
      pack.position.set(0, 0.35, -1.05)
      const packBody = new THREE.Mesh(new THREE.BoxGeometry(1.7, 1.5, 0.7), armor)
      pack.add(packBody)
      for (const side of [-1, 1]) {
        const tank = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.42, 1.7, 10), dark)
        tank.position.set(side * 0.62, 0.15, -0.22)
        const nozzle = new THREE.Mesh(
          new THREE.CylinderGeometry(0.22, 0.4, 0.78, 10),
          new THREE.MeshStandardMaterial({
            color: 0x223322,
            emissive: 0x44ff77,
            emissiveIntensity: 1.6,
            metalness: 0.5,
            roughness: 0.35,
          }),
        )
        nozzle.position.set(side * 0.55, -0.85, -0.15)
        pack.add(tank, nozzle)
        this.thrusters.push(nozzle)
      }
      const rad = new THREE.PointLight(0x66ff88, 4.2, 14)
      rad.position.set(0, 0, -0.6)
      pack.add(rad)
      this.torso.add(pack)
    } else {
      for (const side of [-1, 1]) {
        const thruster = new THREE.Mesh(
          new THREE.CylinderGeometry(0.2, 0.3, 0.48, 8),
          new THREE.MeshStandardMaterial({ color: 0x333333, emissive: 0xff6622, emissiveIntensity: 0.8, metalness: 0.6, roughness: 0.4 }),
        )
        thruster.position.set(side * 1.05, -0.95, -0.85)
        thruster.rotation.x = Math.PI / 2
        this.torso.add(thruster)
        this.thrusters.push(thruster)
      }
    }

    this.root.add(this.torso)
  }

  private makeLeg(rust: THREE.Material, armor: THREE.Material, dark: THREE.Material, x: number, heavy: boolean): THREE.Group {
    const leg = new THREE.Group()
    leg.position.set(x, 2.4, 0)
    const tw = heavy ? 0.72 : 0.48
    const thigh = new THREE.Mesh(new THREE.BoxGeometry(tw, 1.3, tw + 0.08), rust)
    thigh.position.y = -0.65
    thigh.castShadow = true
    const shin = new THREE.Mesh(new THREE.BoxGeometry(tw - 0.08, 1.2, tw), dark)
    shin.position.y = -1.7
    shin.castShadow = true
    const foot = new THREE.Mesh(new THREE.BoxGeometry(tw + 0.22, 0.3, heavy ? 1.25 : 1.05), rust)
    foot.position.set(0, -2.3, 0.2)
    foot.castShadow = true
    const piston = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 1.1, 6), dark)
    piston.position.set(tw * 0.45, -1.1, 0)
    const knee = new THREE.Mesh(new THREE.BoxGeometry(tw + 0.12, 0.28, tw + 0.16), armor)
    knee.position.set(0, -1.2, 0.12)
    const greave = new THREE.Mesh(new THREE.BoxGeometry(tw + 0.08, 0.7, 0.16), armor)
    greave.position.set(0, -1.7, tw * 0.55)
    leg.add(thigh, shin, foot, piston, knee, greave)
    return leg
  }

  private makeArm(rust: THREE.Material, armor: THREE.Material, dark: THREE.Material, x: number, weaponArm: boolean, kind: 'crusher' | 'reaper'): THREE.Group {
    const arm = new THREE.Group()
    arm.position.set(x, 0.7, 0)
    const thick = kind === 'crusher' ? 0.7 : 0.46
    const upper = new THREE.Mesh(new THREE.BoxGeometry(thick, 1.3, thick), rust)
    upper.position.y = -0.6
    upper.castShadow = true
    const pauldron = new THREE.Mesh(new THREE.BoxGeometry(thick + 0.45, 0.42, thick + 0.4), armor)
    pauldron.position.set(kind === 'crusher' ? Math.sign(x) * 0.12 : 0, 0.15, 0)
    pauldron.castShadow = true
    const fore = new THREE.Mesh(new THREE.BoxGeometry(thick - 0.08, 1.2, thick - 0.04), dark)
    fore.position.y = -1.7
    fore.castShadow = true
    const bracer = new THREE.Mesh(new THREE.BoxGeometry(thick + 0.08, 0.55, thick + 0.1), armor)
    bracer.position.y = -1.55
    arm.add(upper, pauldron, fore, bracer)
    if (weaponArm && kind === 'crusher') {
      this.hammer.position.set(0, -2.55, 0.2)
      const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.14, 1.9, 8), dark)
      const head = new THREE.Mesh(new THREE.BoxGeometry(2.35, 1.2, 1.28), rust)
      head.position.y = -1.05
      head.castShadow = true
      const band = new THREE.Mesh(new THREE.BoxGeometry(2.48, 0.22, 1.38), armor)
      band.position.y = -1.05
      const spike = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.45, 6), dark)
      spike.position.set(0, -0.95, 0.7)
      spike.rotation.x = Math.PI / 2
      this.hammer.add(handle, head, band, spike)
      arm.add(this.hammer)
    } else if (weaponArm && kind === 'reaper') {
      this.hammer.position.set(0, -2.35, 0.15)
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, 2.6, 8), dark)
      shaft.position.y = 0.2
      const blade = new THREE.Mesh(
        new THREE.TorusGeometry(1.55, 0.12, 8, 22, Math.PI * 1.25),
        new THREE.MeshStandardMaterial({
          color: 0x9dffb0,
          emissive: 0x44ff77,
          emissiveIntensity: 2.2,
          metalness: 0.35,
          roughness: 0.28,
        }),
      )
      blade.position.set(0.15, -1.15, 0.1)
      blade.rotation.set(0.2, 0.4, Math.PI / 2)
      const edge = new THREE.Mesh(new THREE.TorusGeometry(1.55, 0.04, 6, 22, Math.PI * 1.25), new THREE.MeshBasicMaterial({ color: 0xd8ffe4 }))
      edge.position.copy(blade.position)
      edge.rotation.copy(blade.rotation)
      this.hammer.add(shaft, blade, edge)
      arm.add(this.hammer)
    } else {
      const claw = new THREE.Mesh(new THREE.BoxGeometry(kind === 'crusher' ? 0.62 : 0.4, 0.38, 0.9), rust)
      claw.position.set(0, -2.4, 0.25)
      arm.add(claw)
      if (kind === 'reaper') {
        const hook = new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.55, 6), armor)
        hook.position.set(0, -2.55, 0.7)
        hook.rotation.x = Math.PI / 2
        arm.add(hook)
      }
    }
    return arm
  }
}

// silence unused Limb if tree-shaken oddly
export type { Limb }
