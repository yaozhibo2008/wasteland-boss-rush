import * as THREE from 'three'
import { ARENA_RADIUS, PLAYER_RADIUS, approachAngle, clamp, yawFromDir } from './math'
import type { Input } from './input'

export type PlayerAction = 'idle' | 'move' | 'attack' | 'dash' | 'charge' | 'hurt' | 'ultimate' | 'dead'

export interface PlayerEvents {
  onSlash: (combo: number, origin: THREE.Vector3, yaw: number) => void
  onShoot: (origin: THREE.Vector3, dir: THREE.Vector3) => void
  onDash: () => void
  onJump: () => void
  onLand: (hard: boolean) => void
  onUltimate: () => void
  onChargeStart: () => void
  onChargeStop: () => void
}

export class Player {
  readonly root = new THREE.Group()
  readonly visual = new THREE.Group()
  readonly weapon = new THREE.Group()
  readonly position = this.root.position

  hp = 120
  maxHp = 120
  stamina = 100
  energy = 0
  yaw = Math.PI
  vy = 0
  grounded = true
  jumpsLeft = 2
  action: PlayerAction = 'idle'
  invuln = 0
  dashTimer = 0
  dashAge = 99
  attackTimer = 0
  combo = 0
  comboWindow = 0
  hurtTimer = 0
  ultimateTimer = 0
  charging = false
  alive = true
  coyote = 0
  landSquash = 0
  stride = 0
  moveSpeed = 0

  private model: THREE.Object3D
  private gauntletGlow: THREE.PointLight
  private aura: THREE.Mesh
  private events: PlayerEvents
  private attackHit = false
  private shootCooldown = 0
  private dashDir = new THREE.Vector3(0, 0, -1)
  private wasGrounded = true

  constructor(model: THREE.Object3D, events: PlayerEvents) {
    this.model = model
    this.events = events
    this.visual.add(model)
    this.root.add(this.visual)
    this.buildWeapon()
    this.root.add(this.weapon)

    this.aura = new THREE.Mesh(
      new THREE.SphereGeometry(1.15, 16, 12),
      new THREE.MeshBasicMaterial({
        color: 0xffc46a,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    )
    this.aura.position.y = 0.95
    this.root.add(this.aura)

    this.gauntletGlow = new THREE.PointLight(0x66e8ff, 1.6, 5)
    this.weapon.add(this.gauntletGlow)
    this.root.position.set(0, 0, 11)
  }

  reset(heal = true): void {
    if (heal) this.hp = this.maxHp
    else this.hp = Math.min(this.maxHp, this.hp + 45)
    this.stamina = 100
    this.energy = Math.min(this.energy, 40)
    this.yaw = Math.PI
    this.vy = 0
    this.grounded = true
    this.jumpsLeft = 2
    this.action = 'idle'
    this.invuln = 0.6
    this.dashTimer = 0
    this.attackTimer = 0
    this.combo = 0
    this.hurtTimer = 0
    this.ultimateTimer = 0
    this.charging = false
    this.alive = true
    this.root.position.set(0, 0, 11)
    this.root.rotation.set(0, 0, 0)
    this.visual.position.set(0, 0, 0)
    this.visual.rotation.set(0, 0, 0)
    this.visual.scale.set(1, 1, 1)
  }

  get handWorld(): THREE.Vector3 {
    const v = new THREE.Vector3()
    this.weapon.getWorldPosition(v)
    return v
  }

  addEnergy(amount: number): void {
    this.energy = clamp(this.energy + amount, 0, 100)
  }

  takeDamage(amount: number, fromX: number, fromZ: number): boolean {
    if (!this.alive || this.invuln > 0 || this.dashTimer > 0) return false
    this.hp = Math.max(0, this.hp - amount)
    this.invuln = 0.75
    this.hurtTimer = 0.28
    this.action = 'hurt'
    this.charging = false
    const dx = this.position.x - fromX
    const dz = this.position.z - fromZ
    const len = Math.hypot(dx, dz) || 1
    this.position.x += (dx / len) * 1.4
    this.position.z += (dz / len) * 1.4
    if (this.hp <= 0) {
      this.alive = false
      this.action = 'dead'
    }
    return true
  }

  update(dt: number, input: Input, camYaw: number, lockX: number, lockZ: number, canAct: boolean): void {
    this.invuln = Math.max(0, this.invuln - dt)
    this.dashAge += dt
    this.comboWindow = Math.max(0, this.comboWindow - dt)
    this.shootCooldown = Math.max(0, this.shootCooldown - dt)
    this.landSquash = Math.max(0, this.landSquash - dt * 4)
    if (this.comboWindow <= 0) this.combo = 0

    if (!this.alive) {
      this.animate(dt, 0, 0)
      return
    }

    if (this.ultimateTimer > 0) {
      this.ultimateTimer -= dt
      this.action = 'ultimate'
      this.faceToward(lockX, lockZ, dt, 14)
      this.applyGravity(dt)
      this.animate(dt, 0, 0)
      if (this.ultimateTimer <= 0) this.action = 'idle'
      return
    }

    if (this.hurtTimer > 0) {
      this.hurtTimer -= dt
      this.applyGravity(dt)
      this.animate(dt, 0, 0)
      if (this.hurtTimer <= 0) this.action = 'idle'
      return
    }

    if (this.dashTimer > 0) {
      this.dashTimer -= dt
      this.position.x += this.dashDir.x * 26 * dt
      this.position.z += this.dashDir.z * 26 * dt
      this.clampArena()
      this.action = 'dash'
      this.animate(dt, this.dashDir.x, this.dashDir.z)
      if (this.dashTimer <= 0) this.action = 'idle'
      this.applyGravity(dt)
      return
    }

    const axis = canAct ? input.axis() : { x: 0, z: 0 }
    const wantCharge = canAct && (input.down('KeyQ') || input.down('KeyC'))
    if (wantCharge && this.grounded) {
      if (!this.charging) this.events.onChargeStart()
      this.charging = true
      this.action = 'charge'
      this.addEnergy(32 * dt)
      this.stamina = Math.min(100, this.stamina + 8 * dt)
      this.faceToward(lockX, lockZ, dt, 8)
      this.applyGravity(dt)
      this.animate(dt, 0, 0)
      return
    }
    if (this.charging) {
      this.charging = false
      this.events.onChargeStop()
    }

    if (canAct && (input.just('ShiftLeft') || input.just('ShiftRight') || input.just('KeyL')) && this.stamina >= 22) {
      this.startDash(axis, camYaw, lockX, lockZ)
    }

    if (canAct && input.just('Space')) this.tryJump()

    if (canAct && (input.consumeLeft() || input.just('KeyJ')) && this.attackTimer <= 0) this.startAttack()
    if (canAct && (input.consumeRight() || input.just('KeyK')) && this.shootCooldown <= 0) this.shoot(lockX, lockZ)

    if (canAct && (input.just('KeyE') || input.just('KeyR')) && this.energy >= 100) this.startUltimate()

    if (this.attackTimer > 0) {
      this.attackTimer -= dt
      this.action = 'attack'
      this.faceToward(lockX, lockZ, dt, 16)
      const hitAt = this.combo === 3 ? 0.16 : 0.1
      const elapsed = (this.combo === 3 ? 0.34 : 0.24) - this.attackTimer
      if (!this.attackHit && elapsed >= hitAt) {
        this.attackHit = true
        const origin = this.position.clone()
        this.events.onSlash(this.combo, origin, this.yaw)
      }
      if (this.attackTimer <= 0) this.action = 'idle'
    }

    const speed = this.attackTimer > 0 ? 3.2 : 8.4
    const sin = Math.sin(camYaw)
    const cos = Math.cos(camYaw)
    const worldX = axis.x * cos + axis.z * sin
    const worldZ = axis.x * sin - axis.z * cos
    const moving = Math.hypot(worldX, worldZ) > 0.05
    if (moving && this.attackTimer <= 0) {
      this.position.x += worldX * speed * dt
      this.position.z += worldZ * speed * dt
      this.yaw = approachAngle(this.yaw, yawFromDir(worldX, worldZ), 12 * dt)
      this.action = 'move'
      this.stride += dt * 11
    } else if (this.attackTimer <= 0 && this.action !== 'attack') {
      this.action = moving ? 'move' : 'idle'
      this.faceToward(lockX, lockZ, dt, 6)
    }
    this.moveSpeed = moving ? speed : 0
    this.clampArena()
    this.stamina = Math.min(100, this.stamina + 18 * dt)
    this.applyGravity(dt)
    this.animate(dt, worldX, worldZ)
  }

  consumeAttackHit(): { combo: number; range: number; damage: number } | null {
    if (!this.attackHit) return null
    this.attackHit = false
    const combo = this.combo
    return {
      combo,
      range: combo === 3 ? 3.6 : 3.1,
      damage: combo === 1 ? 16 : combo === 2 ? 18 : 30,
    }
  }

  private startDash(axis: { x: number; z: number }, camYaw: number, lockX: number, lockZ: number): void {
    this.stamina -= 22
    this.dashTimer = 0.2
    this.dashAge = 0
    this.invuln = Math.max(this.invuln, 0.24)
    const sin = Math.sin(camYaw)
    const cos = Math.cos(camYaw)
    let x = axis.x * cos + axis.z * sin
    let z = axis.x * sin - axis.z * cos
    if (Math.hypot(x, z) < 0.1) {
      x = this.position.x - lockX
      z = this.position.z - lockZ
    }
    const len = Math.hypot(x, z) || 1
    this.dashDir.set(x / len, 0, z / len)
    this.yaw = yawFromDir(this.dashDir.x, this.dashDir.z)
    this.events.onDash()
  }

  private tryJump(): void {
    if (this.grounded || this.coyote > 0) {
      this.vy = 8.6
      this.grounded = false
      this.coyote = 0
      this.jumpsLeft = 1
      this.visual.scale.set(0.86, 1.18, 0.86)
      this.events.onJump()
      return
    }
    if (this.jumpsLeft > 0) {
      this.vy = 7.6
      this.jumpsLeft = 0
      this.visual.scale.set(0.9, 1.14, 0.9)
      this.events.onJump()
    }
  }

  private startAttack(): void {
    this.combo = this.comboWindow > 0 ? Math.min(3, this.combo + 1) : 1
    this.comboWindow = 0.55
    this.attackTimer = this.combo === 3 ? 0.34 : 0.24
    this.attackHit = false
    this.action = 'attack'
  }

  private shoot(lockX: number, lockZ: number): void {
    this.shootCooldown = 0.38
    this.faceToward(lockX, lockZ, 1, 40)
    const origin = this.handWorld
    origin.y = Math.max(1.1, origin.y)
    const dir = new THREE.Vector3(lockX - this.position.x, 1.6 - origin.y, lockZ - this.position.z)
    if (dir.lengthSq() < 0.01) dir.set(Math.sin(this.yaw), 0, Math.cos(this.yaw))
    this.events.onShoot(origin, dir)
    this.addEnergy(2)
  }

  private startUltimate(): void {
    this.energy = 0
    this.ultimateTimer = 1.35
    this.invuln = 1.4
    this.action = 'ultimate'
    this.events.onUltimate()
  }

  private faceToward(x: number, z: number, dt: number, rate: number): void {
    const target = yawFromDir(x - this.position.x, z - this.position.z)
    this.yaw = approachAngle(this.yaw, target, rate * dt)
  }

  private applyGravity(dt: number): void {
    this.wasGrounded = this.grounded
    if (!this.grounded) this.vy -= 24 * dt
    this.position.y += this.vy * dt
    if (this.position.y <= 0) {
      const impact = -this.vy
      this.position.y = 0
      this.vy = 0
      this.grounded = true
      this.jumpsLeft = 2
      this.coyote = 0.1
      if (!this.wasGrounded) {
        this.landSquash = 1
        this.events.onLand(impact > 10)
      }
    } else {
      this.grounded = false
      this.coyote = Math.max(0, this.coyote - dt)
    }
  }

  private clampArena(): void {
    const r = Math.hypot(this.position.x, this.position.z)
    const max = ARENA_RADIUS - 1.4
    if (r > max) {
      this.position.x *= max / r
      this.position.z *= max / r
    }
  }

  private animate(dt: number, moveX: number, moveZ: number): void {
    this.root.rotation.y = this.yaw
    const bob = this.grounded && this.moveSpeed > 0.1 ? Math.sin(this.stride) * 0.06 : Math.sin(performance.now() * 0.003) * 0.015
    this.visual.position.y = bob

    const localX = moveX * Math.cos(-this.yaw) - moveZ * Math.sin(-this.yaw)
    const localZ = moveX * Math.sin(-this.yaw) + moveZ * Math.cos(-this.yaw)
    let leanX = clamp(-localZ * 0.08, -0.28, 0.28)
    let leanZ = clamp(localX * 0.1, -0.32, 0.32)
    if (this.action === 'dash') leanX = -0.42
    if (this.action === 'attack') leanX = -0.18 - this.combo * 0.04
    if (this.action === 'charge') leanX = 0.08
    if (this.action === 'ultimate') leanX = -0.25
    this.visual.rotation.x += (leanX - this.visual.rotation.x) * Math.min(1, 12 * dt)
    this.visual.rotation.z += (leanZ - this.visual.rotation.z) * Math.min(1, 12 * dt)

    const squash = this.landSquash
    const targetY = this.grounded ? 1 - squash * 0.16 : 1.06
    const targetXZ = this.grounded ? 1 + squash * 0.12 : 0.94
    this.visual.scale.x += (targetXZ - this.visual.scale.x) * Math.min(1, 14 * dt)
    this.visual.scale.z += (targetXZ - this.visual.scale.z) * Math.min(1, 14 * dt)
    this.visual.scale.y += (targetY - this.visual.scale.y) * Math.min(1, 14 * dt)

    const swing = this.action === 'attack' ? Math.sin((1 - this.attackTimer * 3) * Math.PI) : 0
    this.weapon.rotation.z = -0.4 - swing * 1.4
    this.weapon.rotation.x = swing * 0.8
    this.weapon.position.set(0.42, 1.02 + bob, 0.18 + swing * 0.35)

    const auraMat = this.aura.material as THREE.MeshBasicMaterial
    const auraTarget = this.charging ? 0.22 : this.action === 'ultimate' ? 0.4 : this.energy >= 100 ? 0.1 : 0
    auraMat.opacity += (auraTarget - auraMat.opacity) * Math.min(1, 8 * dt)
    this.aura.scale.setScalar(1 + Math.sin(performance.now() * 0.008) * 0.05 + (this.charging ? 0.15 : 0))
    this.gauntletGlow.intensity = this.action === 'attack' || this.action === 'ultimate' ? 3.2 : 1.4

    this.visual.visible = true
    this.visual.traverse((obj) => {
      const mesh = obj as THREE.Mesh
      if (!mesh.isMesh) return
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
      for (const mat of mats) {
        const std = mat as THREE.MeshStandardMaterial
        if (!std.emissive) continue
        if (this.invuln > 0 && this.dashTimer <= 0 && this.alive) std.emissive.setHex(0x441810)
        else if (this.charging || this.action === 'ultimate') std.emissive.setHex(0x3a2808)
        else std.emissive.setHex(0x000000)
      }
    })
  }

  private buildWeapon(): void {
    const metal = new THREE.MeshStandardMaterial({ color: 0x8a9098, metalness: 0.9, roughness: 0.28 })
    const glow = new THREE.MeshStandardMaterial({
      color: 0x66e8ff,
      emissive: 0x33c8ff,
      emissiveIntensity: 2.2,
      metalness: 0.3,
      roughness: 0.25,
    })
    const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.11, 0.22, 10), metal)
    cuff.rotation.z = Math.PI / 2
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.08, 0.85), glow)
    blade.position.z = 0.48
    const tip = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.22, 8), glow)
    tip.rotation.x = Math.PI / 2
    tip.position.z = 0.98
    this.weapon.add(cuff, blade, tip)
    this.weapon.position.set(0.42, 1.02, 0.18)
  }
}
