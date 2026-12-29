import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { assetUrl } from './math'

export interface SurfaceMaps {
  map: THREE.Texture
  normalMap: THREE.Texture
  roughnessMap: THREE.Texture
}

export interface LoadedAssets {
  player: THREE.Object3D
  drum: THREE.Object3D
  crate: THREE.Object3D
  can: THREE.Object3D
  ground: SurfaceMaps
  metal: SurfaceMaps
  sizes: {
    drum: THREE.Vector3
    crate: THREE.Vector3
    can: THREE.Vector3
  }
}

function prepMap(tex: THREE.Texture, color: boolean, repeat: number): THREE.Texture {
  tex.wrapS = THREE.RepeatWrapping
  tex.wrapT = THREE.RepeatWrapping
  tex.repeat.set(repeat, repeat)
  tex.anisotropy = 4
  if (color) tex.colorSpace = THREE.SRGBColorSpace
  tex.needsUpdate = true
  return tex
}

async function loadSurface(loader: THREE.TextureLoader, folder: string, repeat: number): Promise<SurfaceMaps> {
  const [map, normalMap, roughnessMap] = await Promise.all([
    loader.loadAsync(assetUrl(`textures/${folder}/diff.jpg`)),
    loader.loadAsync(assetUrl(`textures/${folder}/nor.jpg`)),
    loader.loadAsync(assetUrl(`textures/${folder}/rough.jpg`)),
  ])
  return {
    map: prepMap(map, true, repeat),
    normalMap: prepMap(normalMap, false, repeat),
    roughnessMap: prepMap(roughnessMap, false, repeat),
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
  const texLoader = new THREE.TextureLoader()
  const jobs: Array<{ key: 'player' | 'drum' | 'crate' | 'can'; url: string; label: string }> = [
    { key: 'player', url: assetUrl('models/player.glb'), label: '幸存者模型' },
    { key: 'drum', url: assetUrl('models/props/drum_steel_a01.glb'), label: '钢桶' },
    { key: 'crate', url: assetUrl('models/props/crate_green_a01.glb'), label: '周转箱' },
    { key: 'can', url: assetUrl('models/props/tools_jerryCan_c01.glb'), label: '燃料罐' },
  ]

  const loaded: Partial<Record<'player' | 'drum' | 'crate' | 'can', THREE.Object3D>> = {}
  let done = 0
  const total = jobs.length + 2

  await Promise.all(jobs.map(async (job) => {
    const gltf = await loader.loadAsync(job.url)
    loaded[job.key] = prepareModel(gltf.scene)
    done += 1
    onProgress(done / total, job.label)
  }))

  const [ground, metal] = await Promise.all([
    loadSurface(texLoader, 'ground', 10),
    loadSurface(texLoader, 'metal', 2.4),
  ])
  done += 2
  onProgress(done / total, '地表与锈蚀材质')

  const player = loaded.player!
  const drum = loaded.drum!
  const crate = loaded.crate!
  const can = loaded.can!

  return {
    player,
    drum,
    crate,
    can,
    ground,
    metal,
    sizes: {
      drum: measure(drum),
      crate: measure(crate),
      can: measure(can),
    },
  }
}
