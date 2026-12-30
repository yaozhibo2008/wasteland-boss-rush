import * as THREE from 'three'
import { damp } from './math'

export type RigBoneName =
  | 'hips' | 'spine' | 'chest' | 'head'
  | 'leftShoulder' | 'leftArm' | 'leftForearm'
  | 'rightShoulder' | 'rightArm' | 'rightForearm'
  | 'leftThigh' | 'leftShin' | 'rightThigh' | 'rightShin'

export interface PlayerRig {
  root: THREE.Object3D
  skinned: THREE.SkinnedMesh
  bones: Record<RigBoneName, THREE.Bone>
  rightHand: THREE.Bone
}

interface BoneDef {
  name: RigBoneName
  parent: RigBoneName | null
  pos: [number, number, number]
}

const BONES: BoneDef[] = [
  { name: 'hips', parent: null, pos: [0, 0.92, 0] },
  { name: 'spine', parent: 'hips', pos: [0, 0.14, 0] },
  { name: 'chest', parent: 'spine', pos: [0, 0.18, 0] },
  { name: 'head', parent: 'chest', pos: [0, 0.26, 0.01] },
  { name: 'leftShoulder', parent: 'chest', pos: [0.14, 0.1, 0] },
  { name: 'leftArm', parent: 'leftShoulder', pos: [0.1, -0.08, 0] },
  { name: 'leftForearm', parent: 'leftArm', pos: [0.08, -0.26, 0.01] },
  { name: 'rightShoulder', parent: 'chest', pos: [-0.14, 0.1, 0] },
  { name: 'rightArm', parent: 'rightShoulder', pos: [-0.1, -0.08, 0] },
  { name: 'rightForearm', parent: 'rightArm', pos: [-0.08, -0.26, 0.01] },
  { name: 'leftThigh', parent: 'hips', pos: [0.09, -0.04, 0] },
  { name: 'leftShin', parent: 'leftThigh', pos: [0.01, -0.42, 0] },
  { name: 'rightThigh', parent: 'hips', pos: [-0.09, -0.04, 0] },
  { name: 'rightShin', parent: 'rightThigh', pos: [-0.01, -0.42, 0] },
]

function findMesh(root: THREE.Object3D): THREE.Mesh | null {
  let found: THREE.Mesh | null = null
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh
    if (!found && mesh.isMesh) found = mesh
  })
  return found
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)))
  return t * t * (3 - 2 * t)
}

function addWeight(list: Array<{ i: number; w: number }>, i: number, w: number): void {
  if (w <= 0.001) return
  list.push({ i, w })
}

function normalizeTop4(list: Array<{ i: number; w: number }>): Array<{ i: number; w: number }> {
  list.sort((a, b) => b.w - a.w)
  const top = list.slice(0, 4)
  const sum = top.reduce((s, v) => s + v.w, 0) || 1
  return top.map((v) => ({ i: v.i, w: v.w / sum }))
}

function skinWeights(x: number, y: number, index: Record<RigBoneName, number>): Array<{ i: number; w: number }> {
  const out: Array<{ i: number; w: number }> = []
  const side = x >= 0 ? 1 : -1
  const ax = Math.abs(x)

  const headW = smoothstep(1.46, 1.56, y)
  const armBand = smoothstep(0.46, 0.58, y) * (1 - smoothstep(1.4, 1.5, y))
  const armSide = smoothstep(0.15, 0.23, ax)
  const armW = armBand * armSide * (1 - headW)
  const legW = (1 - smoothstep(0.86, 0.98, y)) * (1 - armW) * (1 - headW)

  if (headW > 0) addWeight(out, index.head, headW)

  if (armW > 0) {
    const shoulder = 1 - smoothstep(1.22, 1.4, y)
    const forearm = 1 - smoothstep(0.78, 1.02, y)
    const upper = Math.max(0, 1 - forearm) * shoulder
    const sh = Math.max(0, 1 - shoulder)
    if (side > 0) {
      addWeight(out, index.leftShoulder, armW * sh)
      addWeight(out, index.leftArm, armW * upper)
      addWeight(out, index.leftForearm, armW * Math.max(0.15, forearm))
    } else {
      addWeight(out, index.rightShoulder, armW * sh)
      addWeight(out, index.rightArm, armW * upper)
      addWeight(out, index.rightForearm, armW * Math.max(0.15, forearm))
    }
  }

  if (legW > 0) {
    const shin = 1 - smoothstep(0.38, 0.56, y)
    const thigh = 1 - shin
    if (side > 0) {
      addWeight(out, index.leftThigh, legW * Math.max(0.2, thigh))
      addWeight(out, index.leftShin, legW * shin)
    } else {
      addWeight(out, index.rightThigh, legW * Math.max(0.2, thigh))
      addWeight(out, index.rightShin, legW * shin)
    }
  }

  const torso = Math.max(0, 1 - headW - armW - legW)
  if (torso > 0) {
    const chest = smoothstep(1.16, 1.32, y)
    const hips = 1 - smoothstep(0.9, 1.08, y)
    const spine = Math.max(0, 1 - chest - hips)
    addWeight(out, index.chest, torso * chest)
    addWeight(out, index.spine, torso * Math.max(0.15, spine))
    addWeight(out, index.hips, torso * hips)
  }

  if (out.length === 0) addWeight(out, index.hips, 1)
  return normalizeTop4(out)
}

export function rigPlayerModel(model: THREE.Object3D): PlayerRig | null {
  const source = findMesh(model)
  if (!source) return null

  const geometry = source.geometry.clone()
  const pos = geometry.getAttribute('position')
  const skinIndex = new Uint16Array(pos.count * 4)
  const skinWeight = new Float32Array(pos.count * 4)

  const bones: THREE.Bone[] = []
  const boneMap = {} as Record<RigBoneName, THREE.Bone>
  const index = {} as Record<RigBoneName, number>

  for (const def of BONES) {
    const bone = new THREE.Bone()
    bone.name = def.name
    bone.position.set(...def.pos)
    boneMap[def.name] = bone
    index[def.name] = bones.length
    bones.push(bone)
    if (def.parent) boneMap[def.parent].add(bone)
  }

  for (let i = 0; i < pos.count; i++) {
    const weights = skinWeights(pos.getX(i), pos.getY(i), index)
    for (let k = 0; k < 4; k++) {
      skinIndex[i * 4 + k] = weights[k]?.i ?? 0
      skinWeight[i * 4 + k] = weights[k]?.w ?? 0
    }
  }

  geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIndex, 4))
  geometry.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinWeight, 4))

  const material = source.material
  const skinned = new THREE.SkinnedMesh(geometry, material)
  skinned.name = 'PlayerSkinned'
  skinned.castShadow = true
  skinned.receiveShadow = true
  skinned.frustumCulled = false
  skinned.add(boneMap.hips)
  skinned.bind(new THREE.Skeleton(bones))

  const parent = source.parent ?? model
  parent.add(skinned)
  parent.remove(source)

  return {
    root: model,
    skinned,
    bones: boneMap,
    rightHand: boneMap.rightForearm,
  }
}

export class PoseDriver {
  private current = new Map<string, THREE.Euler>()

  dampBone(bone: THREE.Bone, x: number, y: number, z: number, lambda: number, dt: number): void {
    bone.rotation.x = damp(bone.rotation.x, x, lambda, dt)
    bone.rotation.y = damp(bone.rotation.y, y, lambda, dt)
    bone.rotation.z = damp(bone.rotation.z, z, lambda, dt)
  }
}
