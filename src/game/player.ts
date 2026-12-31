import * as THREE from 'three'
import { ARENA_RADIUS, PLAYER_RADIUS, approachAngle, clamp, damp, yawFromDir } from './math'
import type { Input } from './input'
import { PoseDriver, rigPlayerModel, type PlayerRig } from './playerRig'

export type PlayerAction = 'idle' | 'move' | 'attack' | 'dash' | 'charge' | 'hurt' | 'ultimate' | 'shock' | 'dead'

export interface PlayerEvents {
  onSlash: (combo: number, origin: THREE.Vector3, yaw: number) => void
  onShoot: (origin: THREE.Vector3, dir: THREE.Vector3) => void
  onDash: () => void
  onJump: () => void
  onLand: (hard: boolean) => void
  onUltimate: () => void
  onShockwave: () => void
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
  shockTimer = 0
  skillCooldown = 0
  charging = false
  alive = true
  coyote = 0
  landSquash = 0
  stride = 0
  moveSpeed = 0
  deathTime = 0
  debugHold = false

  private model: THREE.Object3D
  private rig: PlayerRig | null
  private pose = new PoseDriver()
  private gauntletGlow: THREE.PointLight
  private aura: THREE.Mesh
  private events: PlayerEvents
  private attackHit = false
  private shootCooldown = 0
  private dashDir = new THREE.Vector3(0, 0, -1)
  private wasGrounded = true
  private runBlend = 0
  private leanBank = 0
  private trail: THREE.Mesh
  private trailLife = 0

  constructor(model: THREE.Object3D, events: PlayerEvents, simpleAnim = false) {
    this.model = model
    this.events = events
    this.visual.add(model)
    this.root.add(this.visual)
    this.rig = simpleAnim ? null : rigPlayerModel(model)
    if (simpleAnim) {
      model.traverse((obj) => {
        const mesh = obj as THREE.Mesh
        if (mesh.isMesh) mesh.castShadow = false
      })
    }
    this.buildWeapon()
    if (this.rig) {
      this.weapon.position.set(0.02, -0.3, 0.05)
      this.weapon.rotation.set(0.15, 0, 0.2)
      this.rig.rightHand.add(this.weapon)
    } else {
      this.root.add(this.weapon)
    }
    this.trail = new THREE.Mesh(
      new THREE.RingGeometry(0.35, 1.15, 18, 1, -0.4, 1.6),
      new THREE.MeshBasicMaterial({
        color: 0x7af0ff,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    )
    this.trail.rotation.x = -Math.PI / 2
    this.root.add(this.trail)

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
    this.shockTimer = 0
    this.skillCooldown = 0
    this.charging = false
    this.alive = true
    this.deathTime = 0
    this.debugHold = false
    this.runBlend = 0
    this.root.position.set(0, 0, 11)
    this.root.rotation.set(0, 0, 0)
    this.visual.position.set(0, 0, 0)
    this.visual.rotation.set(0, 0, 0)
    this.visual.scale.set(1, 1, 1)
  }

  get deathDone(): boolean {
    return !this.alive && this.deathTime >= 1.35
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
    if (this.debugHold) {
      this.animate(dt, this.moveSpeed > 0 ? Math.sin(this.yaw) : 0, this.moveSpeed > 0 ? Math.cos(this.yaw) : 0)
      return
    }

    this.invuln = Math.max(0, this.invuln - dt)
    this.dashAge += dt
    this.comboWindow = Math.max(0, this.comboWindow - dt)
    this.shootCooldown = Math.max(0, this.shootCooldown - dt)
    this.skillCooldown = Math.max(0, this.skillCooldown - dt)
    this.landSquash = Math.max(0, this.landSquash - dt * 4)
    if (this.comboWindow <= 0) this.combo = 0

    if (!this.alive) {
      this.deathTime += dt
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

    if (this.shockTimer > 0) {
      this.shockTimer -= dt
      this.action = 'shock'
      this.applyGravity(dt)
      this.animate(dt, 0, 0)
      if (this.shockTimer <= 0) this.action = 'idle'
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
    if (canAct && input.just('KeyF') && this.skillCooldown <= 0) this.startShockwave()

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
    const worldX = axis.x * cos - axis.z * sin
    const worldZ = -axis.x * sin - axis.z * cos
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
    let x = axis.x * cos - axis.z * sin
    let z = -axis.x * sin - axis.z * cos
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

  private startShockwave(): void {
    this.skillCooldown = 9
    this.shockTimer = 0.32
    this.invuln = Math.max(this.invuln, 0.35)
    this.action = 'shock'
    this.events.onShockwave()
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
    const t = performance.now() * 0.001
    const moving = this.moveSpeed > 0.1 && this.grounded && this.alive
    this.runBlend = damp(this.runBlend, moving ? 1 : 0, moving ? 10 : 7, dt)

    const localX = moveX * Math.cos(-this.yaw) - moveZ * Math.sin(-this.yaw)
    this.leanBank = damp(this.leanBank, clamp(localX * 0.06, -0.08, 0.08), 8, dt)

    const breath = Math.sin(t * 2.1)
    const stride = this.stride
    const swingL = Math.sin(stride)
    const swingR = Math.sin(stride + Math.PI)

    let hipsX = 0
    let hipsY = breath * 0.012
    let hipsZ = Math.sin(t * 0.7) * 0.03
    let spineX = 0.04 + breath * 0.025
    let chestY = Math.sin(t * 0.55) * 0.04
    let headX = -0.04 + Math.sin(t * 1.3) * 0.03
    let headY = Math.sin(t * 0.45) * 0.08
    let lArmX = 0.12 + breath * 0.03
    let rArmX = 0.1 + breath * 0.03
    let lArmZ = 0.18
    let rArmZ = -0.16
    let lForeX = -0.25
    let rForeX = -0.35
    let lThighX = Math.sin(t * 0.7) * 0.03
    let rThighX = -Math.sin(t * 0.7) * 0.03
    let lShinX = 0.06
    let rShinX = 0.05
    let visualPitch = 0
    let visualRoll = this.leanBank
    let weaponTwist = breath * 0.08

    if (this.runBlend > 0.01) {
      const run = this.runBlend
      hipsY += Math.abs(Math.sin(stride)) * 0.045 * run
      hipsZ = this.leanBank * 0.08
      spineX = 0.18 * run
      chestY = swingL * 0.12 * run
      lArmX = swingR * 0.85 * run
      rArmX = swingL * 0.75 * run
      lArmZ = 0.12
      rArmZ = -0.1
      lForeX = -0.55 - Math.max(0, swingR) * 0.25
      rForeX = -0.7 - Math.max(0, swingL) * 0.2
      lThighX = swingL * 0.42 * run
      rThighX = swingR * 0.42 * run
      lShinX = Math.max(0.04, -swingL) * 0.38 * run
      rShinX = Math.max(0.04, -swingR) * 0.38 * run
      visualPitch = 0.03 * run
      weaponTwist = swingL * 0.2
    }

    if (!this.grounded && this.alive) {
      const rising = this.vy > 0.4
      visualPitch = rising ? -0.12 : 0.18
      lThighX = rising ? -0.55 : -0.25
      rThighX = rising ? -0.15 : 0.35
      lShinX = rising ? 0.9 : 0.45
      rShinX = rising ? 0.35 : 0.7
      lArmX = rising ? -0.7 : 0.35
      rArmX = rising ? -0.45 : 0.55
      lForeX = -0.4
      rForeX = -0.5
    }

    if (this.action === 'attack' || this.action === 'ultimate') {
      const dur = this.combo === 3 || this.action === 'ultimate' ? 0.34 : 0.24
      const elapsed = Math.max(0, dur - this.attackTimer)
      const u = Math.min(1, elapsed / dur)
      const wind = u < 0.28 ? u / 0.28 : 1
      const slash = u < 0.28 ? 0 : u < 0.62 ? (u - 0.28) / 0.34 : 1
      const recover = u < 0.62 ? 0 : (u - 0.62) / 0.38
      const dir = this.combo === 2 ? -1 : 1
      const heavy = this.combo === 3 || this.action === 'ultimate'
      hipsZ = dir * (heavy ? 0.28 : 0.16) * (slash - recover * 0.6)
      chestY = dir * (-0.55 * wind + 0.95 * slash - 0.25 * recover)
      spineX = heavy ? -0.15 + slash * 0.45 : 0.08
      rArmX = -1.15 * wind + (heavy ? 1.7 : 1.25) * slash - 0.35 * recover
      rArmZ = dir * (-0.9 * wind + 1.35 * slash)
      rForeX = -1.1 * wind + 0.35 * slash
      lArmX = 0.35 * wind - 0.2 * slash
      visualPitch = heavy ? 0.22 * slash : 0.08 * slash
      weaponTwist = dir * (slash - wind) * 1.1
      if (heavy) {
        lThighX = -0.35 * slash
        rThighX = 0.45 * slash
        hipsY -= 0.04 * slash
      }
      this.trailLife = 0.16
    }

    if (this.action === 'dash') {
      const u = 1 - Math.max(0, this.dashTimer) / 0.2
      visualPitch = 0.55 + Math.sin(u * Math.PI) * 0.35
      visualRoll = 0.28
      hipsY = -0.22
      lThighX = -1.1
      rThighX = -0.7
      lShinX = 1.3
      rShinX = 1.15
      lArmX = -0.8
      rArmX = -0.6
      spineX = 0.45
    } else if (this.dashAge < 0.28 && this.alive) {
      const recover = 1 - this.dashAge / 0.28
      visualPitch = 0.25 * recover
      hipsY = -0.06 * recover
    }

    if (this.action === 'hurt') {
      spineX = -0.35
      chestY = 0.2
      headX = -0.25
      lArmX = -0.7
      rArmX = -0.55
      visualPitch = -0.18
    }

    if (this.action === 'shock') {
      spineX = 0.2
      lArmX = -1.15
      rArmX = -1.05
      lArmZ = 0.7
      rArmZ = -0.7
      visualPitch = 0.12
    }

    if (this.action === 'charge') {
      spineX = 0.12
      lArmX = -0.55
      rArmX = -0.7
      lForeX = -0.9
      rForeX = -1.0
    }

    if (!this.alive) {
      const d = this.deathTime
      if (d < 0.35) {
        const k = d / 0.35
        spineX = -0.4 * k
        visualPitch = -0.25 * k
        lArmX = -0.8 * k
        rArmX = -0.6 * k
      } else if (d < 0.8) {
        const k = (d - 0.35) / 0.45
        visualPitch = -0.25 - 0.7 * k
        hipsY = -0.25 * k
        lThighX = -1.2 * k
        rThighX = -1.0 * k
        lShinX = 1.4 * k
        rShinX = 1.3 * k
      } else {
        const k = Math.min(1, (d - 0.8) / 0.5)
        visualPitch = -0.95 - 0.5 * k
        hipsY = -0.25 - 0.45 * k
        lThighX = -1.2 - 0.2 * k
        rThighX = -1.0
        lShinX = 1.4 - 0.8 * k
        rShinX = 1.3 - 0.7 * k
        lArmX = -0.3
        rArmX = 0.4
      }
    }

    const squash = this.landSquash
    const targetY = this.grounded ? 1 - squash * 0.14 : 1.05
    const targetXZ = this.grounded ? 1 + squash * 0.1 : 0.95
    this.visual.scale.x = damp(this.visual.scale.x, targetXZ, 14, dt)
    this.visual.scale.z = damp(this.visual.scale.z, targetXZ, 14, dt)
    this.visual.scale.y = damp(this.visual.scale.y, targetY, 14, dt)
    this.visual.rotation.x = damp(this.visual.rotation.x, visualPitch, 12, dt)
    this.visual.rotation.z = damp(this.visual.rotation.z, visualRoll, 10, dt)
    const groundedY = this.alive && this.grounded && this.action !== 'dash' ? 0 : hipsY
    this.visual.position.y = damp(this.visual.position.y, groundedY, 12, dt)
    if (!this.rig) {
      const swing = this.action === 'attack' ? Math.sin((1 - this.attackTimer * 3) * Math.PI) : 0
      this.weapon.rotation.z = -0.35 - swing * 1.2
      this.weapon.rotation.x = swing * 0.7
      this.weapon.position.set(0.42, 1.02, 0.18 + swing * 0.3)
      if (this.action === 'move') this.visual.rotation.x = damp(this.visual.rotation.x, 0.16, 10, dt)
    }

    if (this.rig) {
      const b = this.rig.bones
      const lam = 14
      this.pose.dampBone(b.hips, hipsX, 0, hipsZ, lam, dt)
      this.pose.dampBone(b.spine, spineX, 0, 0, lam, dt)
      this.pose.dampBone(b.chest, breath * 0.03, chestY, 0, lam, dt)
      this.pose.dampBone(b.head, headX, headY, 0, 10, dt)
      this.pose.dampBone(b.leftArm, lArmX, 0, lArmZ, lam, dt)
      this.pose.dampBone(b.rightArm, rArmX, 0, rArmZ, lam, dt)
      this.pose.dampBone(b.leftForearm, lForeX, 0, 0, lam, dt)
      this.pose.dampBone(b.rightForearm, rForeX, weaponTwist, 0, lam, dt)
      this.pose.dampBone(b.leftThigh, lThighX, 0, 0.04, lam, dt)
      this.pose.dampBone(b.rightThigh, rThighX, 0, -0.04, lam, dt)
      this.pose.dampBone(b.leftShin, lShinX, 0, 0, lam, dt)
      this.pose.dampBone(b.rightShin, rShinX, 0, 0, lam, dt)
    }

    this.trailLife = Math.max(0, this.trailLife - dt)
    const trailMat = this.trail.material as THREE.MeshBasicMaterial
    trailMat.opacity = this.trailLife > 0 ? Math.min(0.7, this.trailLife * 5) : 0
    if (this.trailLife > 0) {
      const tip = new THREE.Vector3()
      tip.set(0, 0, 0.95)
      this.weapon.localToWorld(tip)
      this.root.worldToLocal(tip)
      this.trail.position.copy(tip)
      this.trail.rotation.z = this.yaw
      this.trail.scale.setScalar(this.combo === 3 ? 1.35 : 1)
    }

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
        if (this.invuln > 0 && this.dashTimer <= 0 && this.alive) std.emissive.setHex(0x661810)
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
