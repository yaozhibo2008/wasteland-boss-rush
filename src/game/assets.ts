import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { assetUrl } from './math'

export interface LoadedAssets {
  player: THREE.Object3D
  drum: THREE.Object3D
  crate: THREE.Object3D
  can: THREE.Object3D
  sizes: {
    drum: THREE.Vector3
    crate: THREE.Vector3
    can: THREE.Vector3
  }
}

function prepareModel(root: THREE.Object3D): THREE.Object3D {
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh
    if (!mesh.isMesh) return
    mesh.castShadow = true
    mesh.receiveShadow = true
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
    for (const mat of mats) {
      const std = mat as THREE.MeshStandardMaterial
      if (std.map) std.map.colorSpace = THREE.SRGBColorSpace
      if (std.emissiveMap) std.emissiveMap.colorSpace = THREE.SRGBColorSpace
      std.needsUpdate = true
    }
  })
  return root
}

function measure(root: THREE.Object3D): THREE.Vector3 {
  const box = new THREE.Box3().setFromObject(root)
  const size = new THREE.Vector3()
  box.getSize(size)
  return size
}

export async function loadAssets(onProgress: (ratio: number, label: string) => void): Promise<LoadedAssets> {
  const loader = new GLTFLoader()
  const jobs: Array<{ key: keyof Omit<LoadedAssets, 'sizes'>; url: string; label: string }> = [
    { key: 'player', url: assetUrl('models/player.glb'), label: '幸存者模型' },
    { key: 'drum', url: assetUrl('models/props/drum_steel_a01.glb'), label: '钢桶' },
    { key: 'crate', url: assetUrl('models/props/crate_green_a01.glb'), label: '周转箱' },
    { key: 'can', url: assetUrl('models/props/tools_jerryCan_c01.glb'), label: '燃料罐' },
  ]

  const loaded: Partial<Record<keyof Omit<LoadedAssets, 'sizes'>, THREE.Object3D>> = {}
  let done = 0

  await Promise.all(jobs.map(async (job) => {
    const gltf = await loader.loadAsync(job.url)
    loaded[job.key] = prepareModel(gltf.scene)
    done += 1
    onProgress(done / jobs.length, job.label)
  }))

  const player = loaded.player!
  const drum = loaded.drum!
  const crate = loaded.crate!
  const can = loaded.can!

  return {
    player,
    drum,
    crate,
    can,
    sizes: {
      drum: measure(drum),
      crate: measure(crate),
      can: measure(can),
    },
  }
}
