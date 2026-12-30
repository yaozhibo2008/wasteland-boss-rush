import * as THREE from 'three'
import { makeArmorTexture, makeCrackTexture, makeHazardTexture, makeRustTexture } from './bossTextures'
import { ARENA_RADIUS, approachAngle, clamp, rand, yawFromDir } from './math'
import type { SurfaceMaps } from './assets'
import type { VfxWorld } from './vfx'

export type BossId = 'crusher' | 'reaper' | 'carrier'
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
  readonly id: 'crusher' | 'reaper'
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
  private flashMats: Array<{ mat: THREE.MeshStandardMaterial; color: THREE.Color; emissive: THREE.Color; intensity: number }> = []
  private flames: THREE.Mesh[] = []
  private halos: THREE.Mesh[] = []
  private thrusterFlare = 0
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
  private telegraphCue = false
  private metalMaps: SurfaceMaps | null

  constructor(id: 'crusher' | 'reaper', vfx: VfxWorld, metalMaps: SurfaceMaps | null = null) {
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
    this.hitFlash = core ? 0.16 : 0.12
    this.flinch = core ? 0.28 : 0.18
    this.thrusterFlare = 0.35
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

  consumeTelegraph(): boolean {
    const cue = this.telegraphCue
    this.telegraphCue = false
    return cue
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
    this.telegraphCue = true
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
    this.torso.rotation.x = this.id === 'crusher' ? 0.16 : 0.22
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
    this.updateBossFx(dt)
    const flinchAmt = this.flinch > 0 ? this.flinch / 0.28 : 0
    const hunch = this.id === 'crusher' ? 0.16 : 0.22
    this.torso.rotation.x = hunch + flinchAmt * 0.28
    this.torso.position.z = -flinchAmt * 0.22
  }

  private updateBossFx(dt: number): void {
    this.thrusterFlare = Math.max(0, this.thrusterFlare - dt)
    const attacking = this.state === 'attack' || this.state === 'telegraph'
    const flare = (attacking ? 1.35 : 0.85) + this.thrusterFlare * 1.4
    const t = performance.now() * 0.012
    this.flames.forEach((flame, i) => {
      const flicker = 0.75 + Math.sin(t + i * 1.7) * 0.22 + Math.sin(t * 2.3 + i) * 0.12
      flame.scale.set(0.85 + flicker * 0.2, flare * flicker, 0.85 + flicker * 0.2)
      const mat = flame.material as THREE.MeshBasicMaterial
      mat.opacity = 0.45 + flicker * 0.35
    })
    this.halos.forEach((halo, i) => {
      halo.rotation.z += dt * (0.8 + i * 0.35)
      halo.rotation.x += dt * 0.25
      const s = 1 + Math.sin(performance.now() * 0.005 + i) * 0.08
      halo.scale.setScalar(s)
    })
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
          color: std.color.clone(),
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
        entry.mat.color.lerp(new THREE.Color(0xffffff), 0.72)
        entry.mat.emissive.setHex(this.lastHitCore ? 0xfff2c4 : 0xffffff)
        entry.mat.emissiveIntensity = this.lastHitCore ? 1.15 : 0.95
      } else {
        entry.mat.color.copy(entry.color)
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

  private addBolt(parent: THREE.Object3D, mat: THREE.Material, x: number, y: number, z: number): void {
    const bolt = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.08, 8), mat)
    bolt.rotation.x = Math.PI / 2
    bolt.position.set(x, y, z)
    parent.add(bolt)
  }

  private makeCrescentGeometry(): THREE.ExtrudeGeometry {
    const shape = new THREE.Shape()
    shape.absarc(0, 0, 1.85, -0.35, Math.PI * 1.22, false)
    shape.absarc(0.18, 0.02, 1.28, Math.PI * 1.18, -0.28, true)
    return new THREE.ExtrudeGeometry(shape, {
      depth: 0.1,
      bevelEnabled: true,
      bevelThickness: 0.035,
      bevelSize: 0.03,
      bevelSegments: 2,
      curveSegments: 18,
    })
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
    const dark = new THREE.MeshStandardMaterial({ color: kind === 'crusher' ? 0x5a534c : 0x2a332c, metalness: 0.62, roughness: 0.42 })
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
    const heat = new THREE.MeshStandardMaterial({
      color: 0xff7a28,
      emissive: 0xff4a10,
      emissiveIntensity: 2.6,
      metalness: 0.2,
      roughness: 0.3,
    })

    if (kind === 'crusher') this.buildCrusher(rust, armor, dark, hazard, crackMat, coreMat, glow, heat)
    else this.buildReaper(rust, armor, dark, hazard, crackMat, coreMat, glow)
    this.root.add(this.torso)
  }

  private buildCrusher(
    rust: THREE.Material,
    armor: THREE.Material,
    dark: THREE.Material,
    hazard: THREE.Material,
    crackMat: THREE.Material,
    coreMat: THREE.Material,
    glow: THREE.Material,
    heat: THREE.Material,
  ): void {
    const pelvis = new THREE.Mesh(new THREE.CylinderGeometry(1.35, 1.55, 0.85, 10), dark)
    pelvis.position.y = 2.45
    pelvis.castShadow = true
    this.root.add(pelvis)
    this.addPlate(this.root, armor, 3.1, 0.32, 1.9, 0, 2.85, 0.08, 0.12, 0, 0)
    this.addPlate(this.root, armor, 2.4, 0.55, 0.28, 0, 2.35, 1.15, -0.2, 0, 0)
    this.addBolt(this.root, dark, -0.7, 2.35, 1.28)
    this.addBolt(this.root, dark, 0.7, 2.35, 1.28)

    this.leftLeg = this.makeLeg(rust, armor, dark, -0.95, true)
    this.rightLeg = this.makeLeg(rust, armor, dark, 0.95, true)
    this.root.add(this.leftLeg, this.rightLeg)

    this.torso.position.y = 3.55
    this.torso.rotation.x = 0.16
    const chest = new THREE.Mesh(new THREE.CylinderGeometry(1.55, 1.85, 2.35, 10), rust)
    chest.scale.set(1.15, 1, 0.82)
    chest.castShadow = true
    this.torso.add(chest)

    const guard = new THREE.Mesh(new THREE.CylinderGeometry(1.7, 1.95, 0.7, 10, 1, false, -0.9, 1.8), armor)
    guard.rotation.x = Math.PI / 2
    guard.position.set(0, 0.35, 0.55)
    guard.castShadow = true
    this.torso.add(guard)
    this.addPlate(this.torso, armor, 2.8, 0.7, 0.28, 0, -0.55, 1.15, -0.18, 0, 0)
    this.addPlate(this.torso, armor, 2.2, 0.55, 0.24, 0, -1.05, 1.05, -0.28, 0, 0)
    this.addBolt(this.torso, dark, -0.85, -0.55, 1.3)
    this.addBolt(this.torso, dark, 0.85, -0.55, 1.3)
    this.addBolt(this.torso, dark, -0.7, -1.05, 1.18)
    this.addBolt(this.torso, dark, 0.7, -1.05, 1.18)

    for (const side of [-1, 1]) {
      const piston = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.12, 1.5, 8), dark)
      piston.position.set(side * 0.55, 0.9, -1.15)
      piston.rotation.x = 0.35
      this.torso.add(piston)
      const sleeve = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.45, 8), armor)
      sleeve.position.set(side * 0.55, 1.35, -1.0)
      this.torso.add(sleeve)
    }
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.34, 0.55, 8), dark)
    neck.position.set(0, 1.35, 0.05)
    this.torso.add(neck)

    this.addCrack(this.torso, crackMat, 2.2, 1.6, 0, 0.05, 1.2)
    this.core = new THREE.Mesh(new THREE.SphereGeometry(0.58, 18, 14), coreMat)
    this.core.position.set(0, 0.12, 1.22)
    this.torso.add(this.core)
    const coreRing = new THREE.Mesh(new THREE.TorusGeometry(0.76, 0.06, 8, 20), glow)
    coreRing.position.copy(this.core.position)
    this.torso.add(coreRing)
    const coreCage = new THREE.Mesh(new THREE.TorusGeometry(0.9, 0.045, 8, 18), dark)
    coreCage.position.copy(this.core.position)
    coreCage.rotation.x = 0.4
    this.torso.add(coreCage)
    const trim = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.16, 0.18), hazard)
    trim.position.set(0, 0.95, 1.2)
    this.torso.add(trim)

    this.head.position.set(0, 1.7, 0.18)
    const skull = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.72, 0.95, 8), dark)
    skull.castShadow = true
    const brow = new THREE.Mesh(new THREE.BoxGeometry(1.45, 0.22, 0.42), armor)
    brow.position.set(0, 0.32, 0.38)
    const jaw = new THREE.Mesh(new THREE.BoxGeometry(1.05, 0.28, 0.7), rust)
    jaw.position.set(0, -0.42, 0.18)
    this.head.add(skull, brow, jaw)
    const eye = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.12, 0.12), new THREE.MeshStandardMaterial({
      color: 0xffeeaa, emissive: 0xff6622, emissiveIntensity: 2.5,
    }))
    eye.position.set(0, 0.05, 0.62)
    this.head.add(eye)
    this.torso.add(this.head)

    this.leftArm = this.makeArm(rust, armor, dark, hazard, heat, -2.2, false, 'crusher')
    this.rightArm = this.makeArm(rust, armor, dark, hazard, heat, 2.2, true, 'crusher')
    this.torso.add(this.leftArm, this.rightArm)

    this.pod.position.set(1.55, 1.05, -0.15)
    const podBody = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.48, 1.15, 8), dark)
    podBody.rotation.z = Math.PI / 2
    const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.18, 0.8, 8), rust)
    tube.rotation.x = Math.PI / 2
    tube.position.z = 0.8
    this.pod.add(podBody, tube)
    this.torso.add(this.pod)

    for (const side of [-1, 1]) {
      const thruster = new THREE.Mesh(
        new THREE.CylinderGeometry(0.22, 0.32, 0.55, 8),
        new THREE.MeshStandardMaterial({ color: 0x333333, emissive: 0xff6622, emissiveIntensity: 0.8, metalness: 0.6, roughness: 0.4 }),
      )
      thruster.position.set(side * 1.15, -0.85, -1.05)
      thruster.rotation.x = Math.PI / 2
      this.torso.add(thruster)
      this.thrusters.push(thruster)
    }
  }

  private buildReaper(
    rust: THREE.Material,
    armor: THREE.Material,
    dark: THREE.Material,
    hazard: THREE.Material,
    crackMat: THREE.Material,
    coreMat: THREE.Material,
    glow: THREE.Material,
  ): void {
    const pelvis = new THREE.Mesh(new THREE.CylinderGeometry(0.72, 0.9, 0.7, 8), dark)
    pelvis.position.y = 2.5
    pelvis.castShadow = true
    this.root.add(pelvis)
    this.addPlate(this.root, armor, 1.7, 0.22, 1.15, 0, 2.82, 0.04, 0.2, 0, 0)

    this.leftLeg = this.makeLeg(rust, armor, dark, -0.55, false)
    this.rightLeg = this.makeLeg(rust, armor, dark, 0.55, false)
    this.root.add(this.leftLeg, this.rightLeg)

    this.torso.position.y = 3.65
    this.torso.rotation.x = 0.22
    const chest = new THREE.Mesh(new THREE.CylinderGeometry(0.85, 1.05, 2.45, 7), rust)
    chest.scale.set(1.05, 1, 0.72)
    chest.castShadow = true
    this.torso.add(chest)
    this.addPlate(this.torso, armor, 1.7, 1.6, 0.18, 0, 0.05, 0.72, -0.12, 0, 0)
    this.addPlate(this.torso, hazard, 0.16, 2.2, 0.9, -0.95, 0.05, 0.05, 0, 0, 0.18)
    this.addPlate(this.torso, armor, 0.22, 1.8, 1.15, 1.05, 0.15, -0.05, 0, 0, -0.35)
    const finL = new THREE.Mesh(new THREE.ConeGeometry(0.18, 1.4, 5), armor)
    finL.position.set(-0.85, 0.9, -0.35)
    finL.rotation.z = 0.7
    const finR = new THREE.Mesh(new THREE.ConeGeometry(0.22, 1.7, 5), armor)
    finR.position.set(1.05, 1.05, -0.2)
    finR.rotation.z = -0.85
    this.torso.add(finL, finR)

    this.addCrack(this.torso, crackMat, 1.4, 1.7, 0, 0.05, 0.82)
    this.core = new THREE.Mesh(new THREE.SphereGeometry(0.48, 18, 14), coreMat)
    this.core.position.set(0, 0.1, 0.88)
    this.torso.add(this.core)
    const coreRing = new THREE.Mesh(new THREE.TorusGeometry(0.66, 0.05, 8, 20), glow)
    coreRing.position.copy(this.core.position)
    this.torso.add(coreRing)

    for (let i = 0; i < 3; i++) {
      const halo = new THREE.Mesh(
        new THREE.TorusGeometry(0.85 + i * 0.28, 0.035, 8, 28),
        new THREE.MeshBasicMaterial({ color: 0x66ff99, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false }),
      )
      halo.position.set(0, 0.15, i === 2 ? -0.9 : 0.2)
      halo.rotation.x = i === 2 ? 0.2 : Math.PI / 2
      this.torso.add(halo)
      this.halos.push(halo)
    }

    this.head.position.set(0, 1.82, 0.2)
    const cowl = new THREE.Mesh(new THREE.ConeGeometry(0.78, 1.35, 6), armor)
    cowl.position.set(0, 0.28, -0.05)
    cowl.rotation.x = 0.25
    cowl.castShadow = true
    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.16, 0.18), new THREE.MeshStandardMaterial({
      color: 0xbaffd0, emissive: 0x44ff88, emissiveIntensity: 2.8,
    }))
    visor.position.set(0, 0.02, 0.48)
    const skull = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.46, 0.7, 7), dark)
    this.head.add(cowl, visor, skull)
    this.torso.add(this.head)

    this.leftArm = this.makeArm(rust, armor, dark, hazard, glow, -1.35, false, 'reaper')
    this.rightArm = this.makeArm(rust, armor, dark, hazard, glow, 1.35, true, 'reaper')
    this.torso.add(this.leftArm, this.rightArm)

    this.pod.position.set(-1.05, 1.05, -0.15)
    const podBody = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.32, 0.9, 8), dark)
    const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.14, 0.7, 8), rust)
    tube.rotation.x = Math.PI / 2
    tube.position.z = 0.7
    this.pod.add(podBody, tube)
    this.torso.add(this.pod)

    const pack = new THREE.Group()
    pack.position.set(0, 0.4, -1.15)
    for (const side of [-1, 1]) {
      const tank = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.34, 1.85, 10), dark)
      tank.position.set(side * 0.55, 0.2, -0.1)
      const nozzle = new THREE.Mesh(
        new THREE.CylinderGeometry(0.18, 0.34, 0.7, 10),
        new THREE.MeshStandardMaterial({ color: 0x223322, emissive: 0x44ff77, emissiveIntensity: 1.8, metalness: 0.5, roughness: 0.35 }),
      )
      nozzle.position.set(side * 0.55, -0.95, -0.1)
      const flame = new THREE.Mesh(
        new THREE.ConeGeometry(0.22, 1.15, 8),
        new THREE.MeshBasicMaterial({ color: 0x7dffb0, transparent: true, opacity: 0.7, blending: THREE.AdditiveBlending, depthWrite: false }),
      )
      flame.position.set(side * 0.55, -1.7, -0.1)
      flame.rotation.x = Math.PI
      pack.add(tank, nozzle, flame)
      this.thrusters.push(nozzle)
      this.flames.push(flame)
    }
    const rad = new THREE.PointLight(0x66ff88, 4.6, 16)
    rad.position.set(0, 0.1, -0.4)
    pack.add(rad)
    this.torso.add(pack)
    const rim = new THREE.PointLight(0x55ff88, 2.2, 10)
    rim.position.set(0, 1.2, 1.4)
    this.torso.add(rim)
  }

  private makeLeg(rust: THREE.Material, armor: THREE.Material, dark: THREE.Material, x: number, heavy: boolean): THREE.Group {
    const leg = new THREE.Group()
    leg.position.set(x, 2.4, 0)
    const tw = heavy ? 0.78 : 0.4
    const thigh = new THREE.Mesh(new THREE.CylinderGeometry(tw * 0.48, tw * 0.55, 1.25, 8), rust)
    thigh.position.y = -0.62
    thigh.castShadow = true
    const shin = new THREE.Mesh(new THREE.CylinderGeometry(tw * 0.4, tw * 0.46, 1.15, 8), dark)
    shin.position.y = -1.7
    shin.castShadow = true
    const foot = new THREE.Mesh(new THREE.BoxGeometry(tw + 0.18, 0.28, heavy ? 1.35 : 1.15), rust)
    foot.position.set(0, -2.32, 0.22)
    foot.castShadow = true
    const piston = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 1.15, 6), dark)
    piston.position.set(tw * 0.5, -1.1, 0)
    const knee = new THREE.Mesh(new THREE.CylinderGeometry(tw * 0.52, tw * 0.52, 0.28, 8), armor)
    knee.rotation.z = Math.PI / 2
    knee.position.set(0, -1.2, 0.08)
    const greave = new THREE.Mesh(new THREE.CylinderGeometry(tw * 0.5, tw * 0.58, 0.7, 8, 1, false, -0.8, 1.6), armor)
    greave.position.set(0, -1.7, 0.12)
    const greave2 = new THREE.Mesh(new THREE.CylinderGeometry(tw * 0.46, tw * 0.52, 0.45, 8, 1, false, -0.8, 1.6), armor)
    greave2.position.set(0, -2.05, 0.14)
    leg.add(thigh, shin, foot, piston, knee, greave, greave2)
    return leg
  }

  private makeArm(
    rust: THREE.Material,
    armor: THREE.Material,
    dark: THREE.Material,
    hazard: THREE.Material,
    heat: THREE.Material,
    x: number,
    weaponArm: boolean,
    kind: 'crusher' | 'reaper',
  ): THREE.Group {
    const arm = new THREE.Group()
    arm.position.set(x, 0.7, 0)
    const thick = kind === 'crusher' ? 0.78 : 0.38
    const upper = new THREE.Mesh(new THREE.CylinderGeometry(thick * 0.42, thick * 0.5, 1.25, 8), rust)
    upper.position.y = -0.6
    upper.castShadow = true
    const fore = new THREE.Mesh(new THREE.CylinderGeometry(thick * 0.36, thick * 0.42, 1.15, 8), dark)
    fore.position.y = -1.7
    fore.castShadow = true
    arm.add(upper, fore)

    if (kind === 'crusher') {
      const pauldron = new THREE.Mesh(new THREE.SphereGeometry(0.95, 10, 8, 0, Math.PI * 2, 0, Math.PI * 0.55), armor)
      pauldron.position.set(Math.sign(x) * 0.15, 0.25, 0)
      pauldron.rotation.z = Math.sign(x) * 0.4
      pauldron.castShadow = true
      const flange = new THREE.Mesh(new THREE.TorusGeometry(0.85, 0.08, 6, 12, Math.PI), hazard)
      flange.position.copy(pauldron.position)
      flange.rotation.x = Math.PI / 2
      arm.add(pauldron, flange)
      this.addBolt(arm, dark, Math.sign(x) * 0.55, 0.35, 0.35)
      this.addBolt(arm, dark, Math.sign(x) * 0.35, 0.15, 0.55)
    } else {
      const fin = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.9, 5), armor)
      fin.position.set(Math.sign(x) * 0.2, 0.15, -0.1)
      fin.rotation.z = Math.sign(x) * 0.9
      arm.add(fin)
    }

    if (weaponArm && kind === 'crusher') {
      this.hammer.position.set(0, -2.05, 0.28)
      const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.14, 1.55, 8), dark)
      const pommel = new THREE.Mesh(new THREE.SphereGeometry(0.18, 8, 8), armor)
      pommel.position.y = 0.78
      const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.32, 0.28, 8), armor)
      collar.position.y = -0.62
      const head = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.62, 2.15, 8), rust)
      head.rotation.z = Math.PI / 2
      head.position.y = -0.92
      head.castShadow = true
      const faceL = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 0.58, 0.28, 8), armor)
      faceL.rotation.z = Math.PI / 2
      faceL.position.set(-1.15, -0.92, 0)
      const faceR = faceL.clone()
      faceR.position.x = 1.15
      const sidePlate = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.7, 0.12), armor)
      sidePlate.position.set(0, -0.92, 0.62)
      const vent = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.12, 0.12), heat)
      vent.position.set(0, -0.92, 0.7)
      this.addBolt(this.hammer, dark, -0.45, -0.92, 0.7)
      this.addBolt(this.hammer, dark, 0.45, -0.92, 0.7)
      this.hammer.add(handle, pommel, collar, head, faceL, faceR, sidePlate, vent)
      arm.add(this.hammer)
    } else if (weaponArm && kind === 'reaper') {
      this.hammer.position.set(0, -2.25, 0.1)
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.09, 2.8, 8), dark)
      shaft.position.y = 0.15
      const spine = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.07, 1.6, 6), armor)
      spine.position.set(0.15, -1.05, 0.05)
      spine.rotation.z = 0.5
      const blade = new THREE.Mesh(
        this.makeCrescentGeometry(),
        new THREE.MeshStandardMaterial({
          color: 0x9dffb0,
          emissive: 0x44ff77,
          emissiveIntensity: 2.4,
          metalness: 0.35,
          roughness: 0.28,
        }),
      )
      blade.position.set(0.05, -1.35, 0.05)
      blade.rotation.set(0.15, 0.2, Math.PI / 2)
      const edge = new THREE.Mesh(
        this.makeCrescentGeometry(),
        new THREE.MeshBasicMaterial({ color: 0xd8ffe4, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false }),
      )
      edge.position.copy(blade.position)
      edge.rotation.copy(blade.rotation)
      edge.scale.setScalar(1.03)
      this.hammer.add(shaft, spine, blade, edge)
      arm.add(this.hammer)
    } else {
      const claw = new THREE.Mesh(new THREE.ConeGeometry(kind === 'crusher' ? 0.28 : 0.16, kind === 'crusher' ? 0.7 : 0.85, 6), rust)
      claw.position.set(0, -2.45, 0.2)
      claw.rotation.x = Math.PI
      arm.add(claw)
    }
    return arm
  }
}

// silence unused Limb if tree-shaken oddly
export type { Limb }
