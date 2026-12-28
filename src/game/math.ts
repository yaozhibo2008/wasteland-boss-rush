import * as THREE from 'three'

export const ARENA_RADIUS = 45
export const PLAYER_RADIUS = 0.46

export function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v))
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t
}

export function damp(current: number, target: number, lambda: number, dt: number): number {
  return lerp(current, target, 1 - Math.exp(-lambda * dt))
}

export function dampVec(current: THREE.Vector3, target: THREE.Vector3, lambda: number, dt: number): void {
  const t = 1 - Math.exp(-lambda * dt)
  current.lerp(target, t)
}

export function rand(min: number, max: number): number {
  return min + Math.random() * (max - min)
}

export function randInt(min: number, max: number): number {
  return Math.floor(rand(min, max + 1))
}

export function angleDelta(from: number, to: number): number {
  let d = to - from
  while (d > Math.PI) d -= Math.PI * 2
  while (d < -Math.PI) d += Math.PI * 2
  return d
}

export function approachAngle(current: number, target: number, maxStep: number): number {
  const d = angleDelta(current, target)
  if (Math.abs(d) <= maxStep) return target
  return current + Math.sign(d) * maxStep
}

export function yawFromDir(x: number, z: number): number {
  return Math.atan2(x, z)
}

export function dist2(ax: number, az: number, bx: number, bz: number): number {
  const dx = ax - bx
  const dz = az - bz
  return dx * dx + dz * dz
}

export function formatTime(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds))
  const m = Math.floor(s / 60)
  const r = s % 60
  return `${m}:${r.toString().padStart(2, '0')}`
}

export function assetUrl(path: string): string {
  const base = import.meta.env.BASE_URL || './'
  return `${base}${path}`.replace(/([^:]\/)\/+/g, '$1')
}

export interface CircleBody {
  x: number
  z: number
  r: number
}

export function separateCircles(a: CircleBody, b: CircleBody, pushA = 1, pushB = 0): void {
  const dx = a.x - b.x
  const dz = a.z - b.z
  const min = a.r + b.r
  const d2 = dx * dx + dz * dz
  if (d2 >= min * min || d2 < 1e-8) return
  const d = Math.sqrt(d2)
  const nx = dx / d
  const nz = dz / d
  const overlap = min - d
  a.x += nx * overlap * pushA
  a.z += nz * overlap * pushA
  b.x -= nx * overlap * pushB
  b.z -= nz * overlap * pushB
}
