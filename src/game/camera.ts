import * as THREE from 'three'
import { damp, dampVec } from './math'

export class ArenaCamera {
  readonly camera: THREE.PerspectiveCamera
  yaw = 0
  pitch = 0.18
  shake = 0
  zoom = 0
  userZoom = 1
  private focus = new THREE.Vector3()
  private desired = new THREE.Vector3()
  private readonly minZoom = 0.72
  private readonly maxZoom = 1.48

  constructor(aspect: number) {
    this.camera = new THREE.PerspectiveCamera(50, aspect, 0.1, 260)
    this.camera.position.set(0, 6, 26)
  }

  addShake(amount: number): void {
    this.shake = Math.min(1.4, this.shake + amount)
  }

  setZoom(amount: number): void {
    this.zoom = amount
  }

  addWheelZoom(deltaY: number): void {
    if (!deltaY) return
    this.userZoom = THREE.MathUtils.clamp(this.userZoom + deltaY * 0.00115, this.minZoom, this.maxZoom)
  }

  orbit(dx: number, dy: number): void {
    this.yaw -= dx * 0.005
    this.pitch = THREE.MathUtils.clamp(this.pitch + dy * 0.003, 0.05, 0.55)
  }

  update(dt: number, player: THREE.Vector3, boss: THREE.Vector3, titleOrbit: boolean, time: number): void {
    if (titleOrbit) {
      const a = time * 0.12
      this.desired.set(Math.sin(a) * 22, 7.5, Math.cos(a) * 22 + 4)
      this.focus.set(0, 2.2, 2)
      dampVec(this.camera.position, this.desired, 2.2, dt)
      this.camera.lookAt(this.focus)
      return
    }

    const midX = player.x * 0.62 + boss.x * 0.38
    const midZ = player.z * 0.62 + boss.z * 0.38
    const sep = Math.hypot(player.x - boss.x, player.z - boss.z)
    const close = Math.max(0, 9 - sep)
    const dist = THREE.MathUtils.clamp((7.2 + sep * 0.16 + close * 0.15 - this.zoom * 3.2) * this.userZoom, 5.2, 18)
    const height = 2.8 + this.pitch * 4.2 + sep * 0.02 + close * 0.28

    const lockYaw = Math.atan2(player.x - boss.x, player.z - boss.z)
    const yaw = lockYaw + this.yaw

    this.desired.set(
      player.x + Math.sin(yaw) * dist,
      player.y + height,
      player.z + Math.cos(yaw) * dist,
    )
    this.focus.set(midX, 2.05 + close * 0.18 + this.zoom * 0.4, midZ)

    if (this.shake > 0) {
      this.desired.x += (Math.random() - 0.5) * this.shake
      this.desired.y += (Math.random() - 0.5) * this.shake * 0.6
      this.shake = Math.max(0, this.shake - dt * 2.4)
    }

    dampVec(this.camera.position, this.desired, 6.5, dt)
    this.camera.lookAt(this.focus)
    this.zoom = damp(this.zoom, 0, 2.5, dt)
  }

  snap(player: THREE.Vector3, boss: THREE.Vector3): void {
    this.yaw = 0
    this.update(1, player, boss, false, 0)
    this.camera.position.copy(this.desired)
    this.camera.lookAt(this.focus)
  }

  resize(aspect: number): void {
    this.camera.aspect = aspect
    this.camera.updateProjectionMatrix()
  }
}
