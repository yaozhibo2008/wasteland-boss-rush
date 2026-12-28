import * as THREE from 'three'
import { loadAssets, type LoadedAssets } from './assets'
import { GameAudio } from './audio'
import { buildArena, resetProps, type ArenaProp, type ArenaWorld } from './arena'
import { Boss, type BossId } from './boss'
import { ArenaCamera } from './camera'
import { Hud, rankFor } from './hud'
import { Input } from './input'
import { dist2, separateCircles } from './math'
import { Player } from './player'
import { VfxWorld } from './vfx'

type Mode = 'loading' | 'title' | 'playing' | 'paused' | 'victory' | 'defeat'
type StartMode = 'rush' | BossId

interface DebugApi {
  ready: boolean
  modelsLoaded: boolean
  errors: string[]
  state: () => Record<string, unknown>
  start: (mode?: StartMode) => void
  advance: (seconds?: number) => number
}

declare global {
  interface Window {
    __WASTELAND__?: DebugApi
  }
}

export class Game {
  private renderer: THREE.WebGLRenderer
  private scene = new THREE.Scene()
  private canvas: HTMLCanvasElement
  private input: Input
  private audio = new GameAudio()
  private hud = new Hud()
  private cam: ArenaCamera
  private vfx: VfxWorld
  private assets: LoadedAssets | null = null
  private arena: ArenaWorld | null = null
  private player: Player | null = null
  private boss: Boss | null = null
  private mode: Mode = 'loading'
  private startMode: StartMode = 'rush'
  private currentBoss: BossId = 'crusher'
  private clock = new THREE.Clock()
  private time = 0
  private fightTime = 0
  private hitstop = 0
  private bulletTime = 0
  private combo = 0
  private comboTimer = 0
  private maxCombo = 0
  private perfectDodges = 0
  private damageTaken = 0
  private ultimateHits = 0
  private ultimateTick = 0
  private errors: string[] = []
  private modelsLoaded = false
  private frames = 0
  private lastError = ''
  private renderMs = 0

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' })
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.25))
    this.renderer.setSize(window.innerWidth, window.innerHeight)
    this.renderer.outputColorSpace = THREE.SRGBColorSpace
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping
    this.renderer.toneMappingExposure = 1.08
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = THREE.PCFShadowMap

    this.cam = new ArenaCamera(window.innerWidth / window.innerHeight)
    this.vfx = new VfxWorld(this.scene)
    this.input = new Input(canvas)
    this.bindUi()
    window.addEventListener('resize', this.onResize)
    this.exposeDebug()
  }

  async start(): Promise<void> {
    try {
      this.assets = await loadAssets((ratio, label) => {
        const fill = document.getElementById('load-fill')
        const text = document.getElementById('load-text')
        if (fill) fill.style.width = `${Math.round(ratio * 100)}%`
        if (text) text.textContent = `${label} ${Math.round(ratio * 100)}%`
      })
      this.modelsLoaded = true
      this.arena = buildArena(this.scene, this.assets)
      this.player = new Player(this.assets.player, {
        onSlash: (combo, origin, yaw) => this.onSlash(combo, origin, yaw),
        onShoot: (origin, dir) => this.onShoot(origin, dir),
        onDash: () => this.onDash(),
        onJump: () => this.audio.jump(),
        onLand: (hard) => { if (hard) this.audio.land() },
        onUltimate: () => this.onUltimate(),
        onChargeStart: () => this.audio.chargeStart(),
        onChargeStop: () => this.audio.chargeStop(),
      })
      this.scene.add(this.player.root)
      const rim = new THREE.PointLight(0xfff1dc, 1.6, 6)
      rim.position.set(0.2, 2.0, 1.1)
      this.player.root.add(rim)
      this.boss = new Boss('crusher', this.vfx)
      this.scene.add(this.boss.root)
      this.show('title-screen')
      this.hide('loading')
      this.mode = 'title'
      this.exposeDebug()
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      this.errors.push(message)
      const text = document.getElementById('load-text')
      if (text) text.textContent = `装载失败：${message}`
      this.exposeDebug()
    }
    this.renderer.setAnimationLoop(() => {
      try {
        this.frame()
      } catch (err) {
        this.lastError = err instanceof Error ? `${err.message}\n${err.stack ?? ''}` : String(err)
        console.error(err)
      }
    })
  }

  private frame(forcedDt?: number, draw = true): void {
    const raw = forcedDt ?? Math.min(0.05, this.clock.getDelta())
    this.frames += 1
    this.time += raw
    this.input.beginFrame()

    if (this.input.just('Escape') && this.mode === 'playing') this.pause()
    else if (this.input.just('Escape') && this.mode === 'paused') this.resume()

    let dt = raw
    if (this.hitstop > 0) {
      this.hitstop -= raw
      dt = 0
    } else if (this.bulletTime > 0) {
      this.bulletTime -= raw
      dt = raw * 0.28
      if (this.bulletTime <= 0) this.hud.setBulletTime(false)
    }

    this.arena?.update(raw, this.time)

    if (this.mode === 'playing' && this.player && this.boss) {
      this.updateFight(dt, raw)
    } else if (this.mode === 'title' && this.player && this.boss) {
      this.player.root.rotation.y = Math.sin(this.time * 0.4) * 0.25 + Math.PI
      this.boss.root.rotation.y = Math.sin(this.time * 0.25) * 0.2
    }

    if (this.input.dragging) this.cam.orbit(this.input.mouseDX, this.input.mouseDY)

    const playerPos = this.player?.position ?? new THREE.Vector3(0, 0, 16)
    const bossPos = this.boss?.position ?? new THREE.Vector3(0, 0, -8)
    this.cam.update(raw, playerPos, bossPos, this.mode === 'title' || this.mode === 'loading', this.time)
    this.vfx.update(this.mode === 'playing' ? Math.max(dt, raw * 0.15) : raw)
    this.hud.update(raw)
    if (draw) {
      const t0 = performance.now()
      this.renderer.render(this.scene, this.cam.camera)
      this.renderMs = performance.now() - t0
    }
    this.input.endFrame()
  }

  private updateFight(dt: number, raw: number): void {
    const player = this.player!
    const boss = this.boss!
    this.fightTime += raw
    this.comboTimer = Math.max(0, this.comboTimer - raw)
    if (this.comboTimer <= 0) this.combo = 0

    player.update(dt, this.input, this.camYaw(), boss.position.x, boss.position.z, true)
    this.resolvePlayerProps(player)
    boss.update(dt, player.position.x, player.position.z, player.position.y)

    this.resolveMelee(player, boss)
    this.resolveProjectiles(player, boss)
    this.resolveBossHits(player, boss)
    this.resolveUltimate(player, boss, raw)

    if (this.bulletTime > 0 && player.dashAge < 0.05) {
      this.vfx.afterimage(player.visual)
    }

    this.hud.setBoss(boss.displayName, boss.stageLabel, boss.phaseLabel, boss.phase === 2, boss.hp, boss.maxHp)
    this.hud.setPlayer(player.hp, player.maxHp, player.stamina, player.energy)
    this.hud.setCombo(this.combo)
    this.hud.setHurt(player.invuln > 0.45 && player.alive)

    if (!player.alive) this.finish(false)
    else if (!boss.alive && boss.root.visible === false) this.finish(true)
    else if (!boss.alive && this.mode === 'playing') {
      // wait for death anim; finish when hidden
    }
  }

  private camYaw(): number {
    const player = this.player!
    const boss = this.boss!
    return Math.atan2(player.position.x - boss.position.x, player.position.z - boss.position.z) + this.cam.yaw
  }

  private onSlash(combo: number, origin: THREE.Vector3, yaw: number): void {
    this.audio.slash(combo === 3)
    this.vfx.slashArc(origin, yaw, combo === 3 ? 3.4 : 2.8, combo === 3 ? 0xffd27a : 0x7af0ff)
  }

  private onShoot(origin: THREE.Vector3, dir: THREE.Vector3): void {
    this.audio.shoot()
    this.vfx.spawnBolt(origin, dir, true, 11, 0x7af0ff)
  }

  private onDash(): void {
    this.audio.dash()
    if (this.player) this.vfx.afterimage(this.player.visual)
  }

  private onUltimate(): void {
    this.audio.ultimate()
    this.hud.flashScreen(0.85)
    this.hud.showCallout('奥义·废土裂空斩', 1.2)
    this.cam.setZoom(1)
    this.cam.addShake(0.6)
    this.hitstop = 0.18
    this.ultimateHits = 8
    this.ultimateTick = 0.12
    if (this.player) this.vfx.auraBurst(this.player.position, 0xffe08a)
  }

  private resolveMelee(player: Player, boss: Boss): void {
    const hit = player.consumeAttackHit()
    if (!hit || !boss.alive) return
    const dx = boss.position.x - player.position.x
    const dz = boss.position.z - player.position.z
    const dist = Math.hypot(dx, dz)
    const facing = Math.sin(player.yaw) * dx + Math.cos(player.yaw) * dz
    if (dist < hit.range + boss.radius && facing > -0.2) {
      boss.takeDamage(hit.damage)
      player.addEnergy(hit.combo === 3 ? 10 : 6)
      this.registerCombo()
      this.audio.hit(true)
      this.vfx.sparks(boss.position.clone().setY(3.2), 0xffd0a0, 12)
      this.hud.spawnDamage(String(hit.damage), boss.position.clone().setY(5.2), this.cam.camera, hit.combo === 3 ? 'crit' : 'normal')
      this.cam.addShake(hit.combo === 3 ? 0.45 : 0.22)
      this.hitstop = hit.combo === 3 ? 0.07 : 0.04
    }
    this.hitPropsNear(player.position.x, player.position.z, hit.range, hit.damage, player)
  }

  private resolveProjectiles(player: Player, boss: Boss): void {
    for (let i = this.vfx.projectiles.length - 1; i >= 0; i--) {
      const p = this.vfx.projectiles[i]
      if (p.fromPlayer && boss.alive) {
        if (dist2(p.mesh.position.x, p.mesh.position.z, boss.position.x, boss.position.z) < (boss.radius + p.radius) ** 2 && p.mesh.position.y < 7) {
          boss.takeDamage(p.damage)
          player.addEnergy(4)
          this.registerCombo()
          this.audio.hit(false)
          this.vfx.sparks(p.mesh.position.clone(), 0x9af0ff, 8)
          this.hud.spawnDamage(String(p.damage), p.mesh.position.clone(), this.cam.camera)
          this.vfx.removeProjectile(i)
          continue
        }
      }
      const prop = this.arena?.props.find((item) => item.alive && dist2(p.mesh.position.x, p.mesh.position.z, item.x, item.z) < (item.radius + p.radius) ** 2)
      if (prop) {
        this.damageProp(prop, p.damage, player)
        this.vfx.removeProjectile(i)
      }
    }
  }

  private resolveBossHits(player: Player, boss: Boss): void {
    const hits = boss.consumeHits()
    for (const hit of hits) {
      this.explodeCansNear(hit.x, hit.z, hit.radius + 1.2, boss)
      const dist = Math.hypot(player.position.x - hit.x, player.position.z - hit.z)
      const airborneSafe = hit.kind === 'blast' && player.position.y > 1.15
      if (dist < hit.radius + 0.4 && !airborneSafe) {
        const perfect = player.dashAge < 0.22 || (player.dashTimer > 0 && player.dashAge < 0.28)
        if (perfect) {
          this.triggerPerfect()
          continue
        }
        if (player.takeDamage(hit.damage, hit.x, hit.z)) {
          this.damageTaken += hit.damage
          this.audio.hurt()
          this.cam.addShake(0.5)
          this.hud.spawnDamage(`-${Math.round(hit.damage)}`, player.position.clone().setY(2.1), this.cam.camera, 'hurt')
          this.combo = 0
        }
      }
    }
  }

  private resolveUltimate(player: Player, boss: Boss, raw: number): void {
    if (this.ultimateHits <= 0 || !boss.alive) return
    this.ultimateTick -= raw
    if (this.ultimateTick > 0) return
    this.ultimateTick = 0.12
    this.ultimateHits -= 1
    const dmg = 16
    boss.takeDamage(dmg)
    this.registerCombo()
    this.vfx.slashArc(player.position, player.yaw + this.ultimateHits * 0.4, 4.2, 0xffe08a)
    this.vfx.sparks(boss.position.clone().setY(3.4), 0xffe08a, 8)
    this.hud.spawnDamage(String(dmg), boss.position.clone().setY(5.4 + Math.random()), this.cam.camera, 'crit')
    this.audio.slash(true)
    this.cam.addShake(0.28)
    this.hitPropsNear(boss.position.x, boss.position.z, 6, 20, player)
  }

  private triggerPerfect(): void {
    this.perfectDodges += 1
    this.bulletTime = 1.15
    this.player?.addEnergy(18)
    this.audio.perfect()
    this.hud.flashScreen(0.45)
    this.hud.showCallout('极限闪避！')
    this.hud.setBulletTime(true)
    if (this.player) this.vfx.afterimage(this.player.visual, 0x9af7ff)
    this.cam.addShake(0.2)
  }

  private registerCombo(): void {
    this.combo += 1
    this.comboTimer = 2.2
    this.maxCombo = Math.max(this.maxCombo, this.combo)
  }

  private resolvePlayerProps(player: Player): void {
    if (!this.arena) return
    for (const prop of this.arena.props) {
      if (!prop.alive) continue
      separateCircles(
        { get x() { return player.position.x }, set x(v: number) { player.position.x = v }, get z() { return player.position.z }, set z(v: number) { player.position.z = v }, r: 0.46 },
        { x: prop.x, z: prop.z, r: prop.radius },
        1,
        0,
      )
    }
  }

  private hitPropsNear(x: number, z: number, range: number, damage: number, player: Player): void {
    if (!this.arena) return
    for (const prop of this.arena.props) {
      if (!prop.alive) continue
      if (dist2(x, z, prop.x, prop.z) < (range + prop.radius) ** 2) this.damageProp(prop, damage, player)
    }
  }

  private damageProp(prop: ArenaProp, damage: number, player: Player | null): void {
    if (!prop.alive) return
    prop.hp -= damage
    if (prop.hp > 0) {
      prop.root.rotation.z = (Math.random() - 0.5) * 0.08
      return
    }
    prop.alive = false
    prop.root.visible = false
    if (prop.explosive) {
      this.audio.explode()
      this.vfx.explosion(new THREE.Vector3(prop.x, 0.3, prop.z), 4.2)
      this.cam.addShake(0.55)
      if (this.boss?.alive && dist2(prop.x, prop.z, this.boss.position.x, this.boss.position.z) < 6.5 ** 2) {
        this.boss.takeDamage(42)
        this.hud.spawnDamage('42', this.boss.position.clone().setY(5), this.cam.camera, 'crit')
        player?.addEnergy(8)
      }
      if (this.player && dist2(prop.x, prop.z, this.player.position.x, this.player.position.z) < 4.2 ** 2) {
        if (this.player.takeDamage(12, prop.x, prop.z)) {
          this.damageTaken += 12
          this.hud.spawnDamage('-12', this.player.position.clone().setY(2), this.cam.camera, 'hurt')
        }
      }
      this.explodeCansNear(prop.x, prop.z, 4.5, this.boss)
    } else {
      this.vfx.sparks(new THREE.Vector3(prop.x, 0.8, prop.z), 0xc0b0a0, 8)
      this.audio.hit(true)
    }
  }

  private explodeCansNear(x: number, z: number, radius: number, _boss: Boss | null): void {
    if (!this.arena) return
    for (const prop of this.arena.props) {
      if (!prop.alive || !prop.explosive) continue
      if (dist2(x, z, prop.x, prop.z) < (radius + prop.radius) ** 2) this.damageProp(prop, 99, this.player)
    }
  }

  private finish(victory: boolean): void {
    if (this.mode !== 'playing') return
    this.mode = victory ? 'victory' : 'defeat'
    this.audio.chargeStop()
    const next = victory && this.startMode === 'rush' && this.currentBoss === 'crusher'
    this.hud.showResult({
      victory,
      rank: rankFor(this.fightTime, this.perfectDodges, this.damageTaken, victory),
      time: this.fightTime,
      dodges: this.perfectDodges,
      combo: this.maxCombo,
      damage: this.damageTaken,
      next,
    })
    this.show('result-screen')
    this.hide('hud')
  }

  private beginFight(bossId: BossId, healPlayer: boolean): void {
    this.currentBoss = bossId
    this.fightTime = 0
    this.combo = 0
    this.maxCombo = 0
    this.perfectDodges = 0
    this.damageTaken = 0
    this.hitstop = 0
    this.bulletTime = 0
    this.ultimateHits = 0
    this.vfx.clearCombat()
    if (this.arena) resetProps(this.arena.props)
    this.player?.reset(healPlayer)
    if (this.boss) {
      this.boss.dispose()
      this.scene.remove(this.boss.root)
    }
    this.boss = new Boss(bossId, this.vfx)
    this.scene.add(this.boss.root)
    this.mode = 'playing'
    this.hide('title-screen')
    this.hide('pause-screen')
    this.hide('result-screen')
    this.show('hud')
    if (this.player && this.boss) this.cam.snap(this.player.position, this.boss.position)
    this.audio.bossRoar()
    this.hud.showCallout(bossId === 'crusher' ? '铁锈重锤手 来袭' : '辐射收割者 来袭', 1.4)
  }

  private startSelected(): void {
    this.audio.unlock()
    this.audio.ui()
    if (this.startMode === 'reaper') this.beginFight('reaper', true)
    else this.beginFight('crusher', true)
  }

  private pause(): void {
    if (this.mode !== 'playing') return
    this.mode = 'paused'
    this.show('pause-screen')
  }

  private resume(): void {
    if (this.mode !== 'paused') return
    this.mode = 'playing'
    this.hide('pause-screen')
  }

  private bindUi(): void {
    document.getElementById('btn-start')?.addEventListener('click', () => this.startSelected())
    document.querySelectorAll<HTMLButtonElement>('.mode-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.mode-btn').forEach((b) => b.classList.remove('active'))
        btn.classList.add('active')
        this.startMode = (btn.dataset.mode as StartMode) || 'rush'
        this.audio.unlock()
        this.audio.ui()
      })
    })
    document.getElementById('btn-pause')?.addEventListener('click', () => this.pause())
    document.getElementById('btn-resume')?.addEventListener('click', () => this.resume())
    document.getElementById('btn-restart')?.addEventListener('click', () => this.beginFight(this.currentBoss, true))
    document.getElementById('btn-title')?.addEventListener('click', () => this.toTitle())
    document.getElementById('btn-retry')?.addEventListener('click', () => {
      this.audio.unlock()
      this.beginFight(this.startMode === 'rush' ? 'crusher' : this.currentBoss, true)
    })
    document.getElementById('btn-next')?.addEventListener('click', () => this.beginFight('reaper', false))
    document.getElementById('btn-result-title')?.addEventListener('click', () => this.toTitle())
    document.getElementById('btn-mute')?.addEventListener('click', () => {
      this.audio.unlock()
      this.hud.setMuted(this.audio.toggleMute())
    })
  }

  private toTitle(): void {
    this.mode = 'title'
    this.hide('pause-screen')
    this.hide('result-screen')
    this.hide('hud')
    this.show('title-screen')
    this.player?.reset(true)
    if (this.boss) {
      this.boss.dispose()
      this.scene.remove(this.boss.root)
    }
    this.boss = new Boss('crusher', this.vfx)
    this.scene.add(this.boss.root)
    if (this.arena) resetProps(this.arena.props)
    this.vfx.clearCombat()
  }

  private show(id: string): void {
    document.getElementById(id)?.classList.remove('hidden')
  }

  private hide(id: string): void {
    document.getElementById(id)?.classList.add('hidden')
  }

  private onResize = (): void => {
    this.renderer.setSize(window.innerWidth, window.innerHeight)
    this.cam.resize(window.innerWidth / window.innerHeight)
  }

  private exposeDebug(): void {
    window.__WASTELAND__ = {
      ready: this.mode !== 'loading',
      modelsLoaded: this.modelsLoaded,
      errors: this.errors,
      state: () => ({
        mode: this.mode,
        boss: this.boss?.displayName,
        bossHp: this.boss?.hp,
        playerHp: this.player?.hp,
        player: this.player ? { x: this.player.position.x, y: this.player.position.y, z: this.player.position.z, visible: this.player.visual.visible } : null,
        bossPos: this.boss ? { x: this.boss.position.x, z: this.boss.position.z } : null,
        modelsLoaded: this.modelsLoaded,
        frames: this.frames,
        time: this.time,
        keys: [...this.input.keys],
        hitstop: this.hitstop,
        lastError: this.lastError,
        renderMs: this.renderMs,
      }),
      start: (mode = 'rush') => {
        this.startMode = mode
        this.startSelected()
      },
      advance: (seconds = 0.5) => {
        const steps = Math.max(1, Math.round(seconds / 0.05))
        for (let i = 0; i < steps; i++) this.frame(0.05, i === steps - 1)
        return this.frames
      },
    }
  }
}
