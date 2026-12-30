import * as THREE from 'three'
import { initialQualityTier, particleBudget, type ParticleBudget, type QualityTier } from './device'
import { rand } from './math'

interface Timed {
  object: THREE.Object3D
  life: number
  max: number
  update?: (t: number, dt: number) => void
}

export interface Projectile {
  mesh: THREE.Mesh
  vel: THREE.Vector3
  life: number
  damage: number
  fromPlayer: boolean
  radius: number
  contact: boolean
}

export interface DangerZone {
  mesh: THREE.Mesh
  x: number
  z: number
  radius: number
  life: number
  maxLife: number
  kind: 'circle' | 'ring' | 'line'
  inner?: number
}

export class VfxWorld {
  readonly group = new THREE.Group()
  readonly projectiles: Projectile[] = []
  readonly dangers: DangerZone[] = []
  private timed: Timed[] = []
  private slashMat = new THREE.MeshBasicMaterial({
    color: 0x7af0ff,
    transparent: true,
    opacity: 0.55,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  })
  private sparkGeo = new THREE.SphereGeometry(0.06, 6, 6)
  private budget: ParticleBudget = particleBudget()

  constructor(scene: THREE.Scene) {
    scene.add(this.group)
  }

  setQuality(tier: QualityTier = initialQualityTier()): void {
    this.budget = particleBudget(tier)
  }

  getBudget(): ParticleBudget {
    return this.budget
  }

  private canSpawn(extra = 1): boolean {
    return this.timed.length + extra <= this.budget.maxTimed
  }

  slashArc(origin: THREE.Vector3, yaw: number, radius: number, color = 0x7af0ff): void {
    const geo = new THREE.RingGeometry(radius * 0.35, radius, 24, 1, -0.9, 1.8)
    const mat = this.slashMat.clone()
    mat.color.setHex(color)
    const mesh = new THREE.Mesh(geo, mat)
    mesh.position.copy(origin)
    mesh.position.y += 1.05
    mesh.rotation.x = -Math.PI / 2
    mesh.rotation.z = -yaw
    this.group.add(mesh)
    this.timed.push({
      object: mesh,
      life: 0.18,
      max: 0.18,
      update: (t) => {
        mat.opacity = 0.55 * (1 - t)
        mesh.scale.setScalar(1 + t * 0.35)
      },
    })
  }

  sparks(pos: THREE.Vector3, color = 0xffc078, count = 10): void {
    const n = Math.min(count, this.budget.sparkBurst, Math.max(0, this.budget.maxTimed - this.timed.length))
    for (let i = 0; i < n; i++) {
      const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 1 })
      const mesh = new THREE.Mesh(this.sparkGeo, mat)
      mesh.position.copy(pos)
      const vel = new THREE.Vector3(rand(-1, 1), rand(0.4, 1.6), rand(-1, 1)).multiplyScalar(rand(3, 7))
      this.group.add(mesh)
      this.timed.push({
        object: mesh,
        life: 0.35,
        max: 0.35,
        update: (_t, dt) => {
          vel.y -= 12 * dt
          mesh.position.addScaledVector(vel, dt)
          mat.opacity = Math.max(0, mat.opacity - dt * 2.6)
        },
      })
    }
  }

  impactBurst(pos: THREE.Vector3, color: number, heavy = false): void {
    this.sparks(pos, color, heavy ? this.budget.impactSparks + 4 : this.budget.impactSparks)
    if (!this.canSpawn(2)) return
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.18, heavy ? 0.42 : 0.3, 20),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false }),
    )
    ring.position.copy(pos)
    ring.rotation.x = -Math.PI / 2
    this.group.add(ring)
    this.timed.push({
      object: ring,
      life: 0.22,
      max: 0.22,
      update: (t) => {
        ring.scale.setScalar(1 + t * (heavy ? 3.4 : 2.2))
        ;(ring.material as THREE.MeshBasicMaterial).opacity = 0.9 * (1 - t)
      },
    })
    const chips = this.budget.explosionDebris > 6 ? 4 : 2
    for (let i = 0; i < chips && this.canSpawn(); i++) {
      const chip = new THREE.Mesh(
        new THREE.TetrahedronGeometry(rand(0.05, 0.11)),
        new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.95 }),
      )
      chip.position.copy(pos)
      const vel = new THREE.Vector3(rand(-1, 1), rand(0.6, 1.8), rand(-1, 1)).multiplyScalar(rand(2.4, 5.2))
      this.group.add(chip)
      this.timed.push({
        object: chip,
        life: 0.32,
        max: 0.32,
        update: (_t, dt) => {
          vel.y -= 14 * dt
          chip.position.addScaledVector(vel, dt)
          chip.rotation.x += dt * 10
          ;(chip.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 0.95 - _t)
        },
      })
    }
  }

  explosion(pos: THREE.Vector3, radius: number): void {
    const flash = new THREE.Mesh(
      new THREE.SphereGeometry(0.6, 12, 12),
      new THREE.MeshBasicMaterial({ color: 0xffc070, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false }),
    )
    flash.position.copy(pos)
    flash.position.y += 0.6
    this.group.add(flash)
    this.timed.push({
      object: flash,
      life: 0.35,
      max: 0.35,
      update: (t) => {
        flash.scale.setScalar(1 + t * radius * 1.4)
        ;(flash.material as THREE.MeshBasicMaterial).opacity = 0.95 * (1 - t)
      },
    })

    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.4, 0.7, 28),
      new THREE.MeshBasicMaterial({ color: 0xff6a2a, transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false }),
    )
    ring.rotation.x = -Math.PI / 2
    ring.position.set(pos.x, 0.08, pos.z)
    this.group.add(ring)
    this.timed.push({
      object: ring,
      life: 0.45,
      max: 0.45,
      update: (t) => {
        ring.scale.setScalar(1 + t * radius * 1.6)
        ;(ring.material as THREE.MeshBasicMaterial).opacity = 0.9 * (1 - t)
      },
    })

    this.sparks(pos.clone().setY(pos.y + 0.8), 0xffb060, this.budget.sparkBurst)

    for (let i = 0; i < this.budget.explosionDebris; i++) {
      const debris = new THREE.Mesh(
        new THREE.BoxGeometry(rand(0.12, 0.28), rand(0.08, 0.18), rand(0.12, 0.3)),
        new THREE.MeshStandardMaterial({ color: 0x3a2a22, metalness: 0.6, roughness: 0.5 }),
      )
      debris.position.copy(pos)
      debris.position.y += 0.4
      const vel = new THREE.Vector3(rand(-1, 1), rand(1.2, 2.4), rand(-1, 1)).multiplyScalar(rand(4, 8))
      this.group.add(debris)
      this.timed.push({
        object: debris,
        life: 0.8,
        max: 0.8,
        update: (_t, dt) => {
          vel.y -= 16 * dt
          debris.position.addScaledVector(vel, dt)
          debris.rotation.x += dt * 8
          debris.rotation.y += dt * 6
          if (debris.position.y < 0.05) {
            debris.position.y = 0.05
            vel.y *= -0.25
            vel.x *= 0.7
            vel.z *= 0.7
          }
        },
      })
    }
  }

  afterimage(source: THREE.Object3D, color = 0x6fe7ff): void {
    const ghosts = this.budget.afterimages
    for (let g = 0; g < ghosts; g++) this.spawnAfterimage(source, color, g * 0.045)
  }

  private spawnAfterimage(source: THREE.Object3D, color: number, delay: number): void {
    if (!this.canSpawn()) return
    const clone = source.clone(true)
    clone.traverse((obj) => {
      const mesh = obj as THREE.Mesh
      if (!mesh.isMesh) return
      mesh.material = new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.38,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
      mesh.castShadow = false
    })
    clone.position.copy(source.getWorldPosition(new THREE.Vector3()))
    clone.quaternion.copy(source.getWorldQuaternion(new THREE.Quaternion()))
    clone.position.y += delay * 0.4
    this.group.add(clone)
    this.timed.push({
      object: clone,
      life: 0.28 + delay,
      max: 0.28 + delay,
      update: (t) => {
        clone.traverse((obj) => {
          const mesh = obj as THREE.Mesh
          if (!mesh.isMesh) return
          const mat = mesh.material as THREE.MeshBasicMaterial
          mat.opacity = 0.42 * (1 - t)
        })
      },
    })
  }

  auraBurst(pos: THREE.Vector3, color = 0xffd27a): void {
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(0.6, 0.08, 8, 28),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false }),
    )
    ring.position.copy(pos)
    ring.position.y += 1
    this.group.add(ring)
    this.timed.push({
      object: ring,
      life: 0.45,
      max: 0.45,
      update: (t) => {
        ring.scale.setScalar(1 + t * 6)
        ring.rotation.x += 0.08
        ;(ring.material as THREE.MeshBasicMaterial).opacity = 0.95 * (1 - t)
      },
    })
  }

  shockwave(pos: THREE.Vector3): void {
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.4, 0.85, 36),
      new THREE.MeshBasicMaterial({ color: 0x9af7ff, transparent: true, opacity: 0.9, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false }),
    )
    ring.rotation.x = -Math.PI / 2
    ring.position.copy(pos)
    ring.position.y = 0.12
    this.group.add(ring)
    this.timed.push({
      object: ring,
      life: 0.42,
      max: 0.42,
      update: (t) => {
        ring.scale.setScalar(1 + t * 9)
        ;(ring.material as THREE.MeshBasicMaterial).opacity = 0.9 * (1 - t)
      },
    })
  }

  spawnBolt(origin: THREE.Vector3, dir: THREE.Vector3, fromPlayer: boolean, damage: number, color: number, contact = false): void {
    const mesh = new THREE.Mesh(
      new THREE.SphereGeometry(fromPlayer ? 0.16 : 0.28, 10, 10),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.95 }),
    )
    mesh.position.copy(origin)
    const glow = new THREE.PointLight(color, 1.4, 6)
    mesh.add(glow)
    this.group.add(mesh)
    this.projectiles.push({
      mesh,
      vel: dir.clone().normalize().multiplyScalar(fromPlayer ? 28 : 18),
      life: 2.2,
      damage,
      fromPlayer,
      radius: fromPlayer ? 0.28 : 0.4,
      contact,
    })
  }

  addDanger(x: number, z: number, radius: number, life: number, kind: DangerZone['kind'] = 'circle'): DangerZone {
    const geo = kind === 'ring'
      ? new THREE.RingGeometry(Math.max(0.2, radius - 0.7), radius, 40)
      : new THREE.CircleGeometry(radius, 36)
    const mat = new THREE.MeshBasicMaterial({
      color: 0xff3b2a,
      transparent: true,
      opacity: 0.28,
      side: THREE.DoubleSide,
      depthWrite: false,
    })
    const mesh = new THREE.Mesh(geo, mat)
    mesh.rotation.x = -Math.PI / 2
    mesh.position.set(x, 0.06, z)
    this.group.add(mesh)
    const zone: DangerZone = { mesh, x, z, radius, life, maxLife: life, kind }
    this.dangers.push(zone)
    return zone
  }

  update(dt: number): void {
    for (let i = this.timed.length - 1; i >= 0; i--) {
      const item = this.timed[i]
      item.life -= dt
      const t = 1 - Math.max(0, item.life) / item.max
      item.update?.(t, dt)
      if (item.life <= 0) {
        this.group.remove(item.object)
        item.object.traverse((obj) => {
          const mesh = obj as THREE.Mesh
          if (!mesh.isMesh) return
          mesh.geometry?.dispose()
          const mat = mesh.material
          if (Array.isArray(mat)) mat.forEach((m) => m.dispose())
          else mat?.dispose()
        })
        this.timed.splice(i, 1)
      }
    }

    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i]
      p.life -= dt
      p.mesh.position.addScaledVector(p.vel, dt)
      if (p.life <= 0 || p.mesh.position.y < 0) this.removeProjectile(i)
    }

    for (let i = this.dangers.length - 1; i >= 0; i--) {
      const d = this.dangers[i]
      d.life -= dt
      const pulse = 0.22 + Math.sin((1 - d.life / d.maxLife) * 18) * 0.08
      ;(d.mesh.material as THREE.MeshBasicMaterial).opacity = Math.max(0.08, pulse)
      if (d.kind === 'ring') {
        const grow = 1 + (1 - d.life / d.maxLife) * 0.15
        d.mesh.scale.setScalar(grow)
      }
      if (d.life <= 0) {
        this.group.remove(d.mesh)
        d.mesh.geometry.dispose()
        ;(d.mesh.material as THREE.Material).dispose()
        this.dangers.splice(i, 1)
      }
    }
  }

  removeProjectile(index: number): void {
    const p = this.projectiles[index]
    this.group.remove(p.mesh)
    p.mesh.geometry.dispose()
    ;(p.mesh.material as THREE.Material).dispose()
    this.projectiles.splice(index, 1)
  }

  clearCombat(): void {
    for (const p of [...this.projectiles]) {
      this.group.remove(p.mesh)
    }
    this.projectiles.length = 0
    for (const d of [...this.dangers]) {
      this.group.remove(d.mesh)
    }
    this.dangers.length = 0
  }
}
