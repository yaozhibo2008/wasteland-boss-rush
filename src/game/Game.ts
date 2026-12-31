import * as THREE from 'three'
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js'
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js'
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js'
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js'
import { loadAssets, type LoadedAssets } from './assets'
import { GameAudio } from './audio'
import { buildArena, resetProps, type ArenaProp, type ArenaWorld } from './arena'
import { Boss, type BossId } from './boss'
import { SwarmBoss } from './swarm'
import { ArenaCamera } from './camera'
import { Hud, rankFor } from './hud'
import { Input } from './input'
import { initialQualityTier, isMobilePerfTarget, isTouchDevice, pixelRatioCap, shadowMapSize, wantsDebugApi, type QualityTier } from './device'
import { dist2, formatTime, separateCircles } from './math'
import { Player } from './player'
import { formatRecordsLine, loadRecords, saveFightRecords } from './records'
import { VfxWorld } from './vfx'

type Mode = 'loading' | 'title' | 'playing' | 'paused' | 'victory' | 'defeat'
type StartMode = 'rush' | BossId
type FightBoss = Boss | SwarmBoss

interface DebugApi {
  ready: boolean
  modelsLoaded: boolean
  errors: string[]
  state: () => Record<string, unknown>
  start: (mode?: StartMode) => void
  advance: (seconds?: number) => number
  pose: (name: string) => void
  closeup: (on: boolean) => void
  finish: (victory: boolean) => void
  probe: () => Record<string, unknown>
  perf: () => Record<string, unknown>
}

declare global {
  interface Window {
    __WASTELAND__?: DebugApi
  }
}

export class Game {
  private renderer: THREE.WebGLRenderer
  private composer: EffectComposer | null = null
  private bloom: UnrealBloomPass | null = null
  private quality: QualityTier = 'high'
  private perfSum = 0
  private perfCount = 0
  private perfSince = 0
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
  private boss: FightBoss | null = null
  private showcaseBoss: Boss | null = null
  private showcase = false
  private closeup = false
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
  private hitCount = 0
  private ultimateHits = 0
  private ultimateTick = 0
  private errors: string[] = []
  private modelsLoaded = false
  private frames = 0
  private lastError = ''
  private renderMs = 0

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas
    this.quality = initialQualityTier()
    const mobilePerf = this.quality === 'fast'
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: !mobilePerf,
      powerPreference: 'high-performance',
    })
    this.renderer.setPixelRatio(pixelRatioCap(this.quality))
    this.renderer.setSize(window.innerWidth, window.innerHeight)
    this.renderer.outputColorSpace = THREE.SRGBColorSpace
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping
    this.renderer.toneMappingExposure = 0.92
    this.renderer.shadowMap.enabled = !mobilePerf
    this.renderer.shadowMap.type = mobilePerf ? THREE.BasicShadowMap : THREE.PCFSoftShadowMap

    this.cam = new ArenaCamera(window.innerWidth / window.innerHeight)
    this.setupBloom()
    this.vfx = new VfxWorld(this.scene)
    this.vfx.setQuality(this.quality)
    this.input = new Input(canvas)
    this.bindUi()
    window.addEventListener('resize', this.onResize)
    document.addEventListener('visibilitychange', this.onVisibility)
    window.addEventListener('blur', this.onWindowBlur)
    window.addEventListener('focus', this.onWindowFocus)
    this.setupTouchUi()
    this.refreshRecords()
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
      this.arena = buildArena(this.scene, this.assets, shadowMapSize(this.quality), this.quality === 'fast')
      this.player = new Player(this.assets.player, {
        onSlash: (combo, origin, yaw) => this.onSlash(combo, origin, yaw),
        onShoot: (origin, dir) => this.onShoot(origin, dir),
        onDash: () => this.onDash(),
        onJump: () => this.audio.jump(),
        onLand: (hard) => { if (hard) this.audio.land() },
        onUltimate: () => this.onUltimate(),
        onShockwave: () => this.onShockwave(),
        onChargeStart: () => this.audio.chargeStart(),
        onChargeStop: () => this.audio.chargeStop(),
      }, this.quality === 'fast')
      this.scene.add(this.player.root)
      if (this.quality === 'fast') this.addBlobShadow(this.player.root, 0.72)
      if (wantsDebugApi()) this.addColliderRing(this.player.root)
      const rim = new THREE.PointLight(0xfff1dc, 1.6, 6)
      rim.position.set(0.2, 2.0, 1.1)
      this.player.root.add(rim)
      this.boss = new Boss('crusher', this.vfx, this.assets.metal)
      this.scene.add(this.boss.root)
      if (this.quality === 'fast') this.addBlobShadow(this.boss.root, 2.2)
      this.show('title-screen')
      this.hide('loading')
      this.mode = 'title'
      this.maybeEnterShowcase()
      this.maybeShowOnboarding()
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
    const raw = forcedDt ?? Math.min(0.05, Math.max(0, this.clock.getDelta()))
    this.frames += 1
    this.time += raw
    this.input.beginFrame()
    this.cam.addWheelZoom(this.input.consumeWheel())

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
      if (this.showcase && this.showcaseBoss) {
        this.player.root.visible = false
        this.boss.root.position.set(-4.2, 0, 0)
        this.showcaseBoss.root.position.set(4.2, 0, 0)
        this.boss.root.rotation.y = 0.35
        this.showcaseBoss.root.rotation.y = -0.35
        this.boss.update(raw, 0, 8, 0)
        this.showcaseBoss.update(raw, 0, 8, 0)
      } else {
        this.player.root.visible = true
        this.player.root.rotation.y = Math.sin(this.time * 0.4) * 0.25 + Math.PI
        this.boss.root.rotation.y = Math.sin(this.time * 0.25) * 0.2
      }
    }

    if (this.input.dragging) this.cam.orbit(this.input.mouseDX, this.input.mouseDY)

    const playerPos = this.player?.position ?? new THREE.Vector3(0, 0, 16)
    const bossPos = this.boss?.position ?? new THREE.Vector3(0, 0, -8)
    if (this.showcase) {
      this.cam.camera.position.set(0, 5.4, 13.5)
      this.cam.camera.lookAt(0, 3.2, 0)
    } else if (this.closeup && this.player) {
      const p = this.player.position
      const yaw = this.player.yaw
      this.cam.camera.position.set(
        p.x + Math.sin(yaw) * 2.3 + Math.cos(yaw) * 1.5,
        p.y + 1.55,
        p.z + Math.cos(yaw) * 2.3 - Math.sin(yaw) * 1.5,
      )
      const lookY = this.player.action === 'dash' || !this.player.alive ? 0.45 : 0.95
      this.cam.camera.lookAt(p.x, p.y + lookY, p.z)
    } else {
      this.cam.update(raw, playerPos, bossPos, this.mode === 'title' || this.mode === 'loading', this.time)
    }
    this.vfx.update(this.mode === 'playing' ? Math.max(dt, raw * 0.15) : raw)
    this.hud.update(raw)
    if (draw) {
      const t0 = performance.now()
      if (this.composer) this.composer.render()
      else this.renderer.render(this.scene, this.cam.camera)
      this.renderMs = performance.now() - t0
      this.watchFrameTime(raw)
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
    this.playBossCues(boss)

    this.resolveMelee(player, boss)
    this.resolveProjectiles(player, boss)
    this.resolveBossHits(player, boss)
    this.resolveUltimate(player, boss, raw)

    if (this.bulletTime > 0 && player.dashAge < 0.05) {
      this.vfx.afterimage(player.visual)
    }

    this.hud.setBoss(boss.displayName, boss.stageLabel, boss.phaseLabel, boss.phase === 2, boss.hp, boss.maxHp)
    this.hud.setPlayer(player.hp, player.maxHp, player.stamina, player.energy)
    this.hud.setSkill(player.skillCooldown)
    this.hud.setCombo(this.combo)
    this.hud.setHurt(player.invuln > 0.45 && player.alive)
    this.hud.setLowHp(player.alive && player.hp / player.maxHp <= 0.32)

    if (!player.alive && player.deathDone) this.finish(false)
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
    if (combo === 3) this.vfx.impactBurst(origin.clone().setY(1.2), 0xffd27a, true)
  }

  private onShoot(origin: THREE.Vector3, dir: THREE.Vector3): void {
    this.audio.shoot()
    this.vfx.spawnBolt(origin, dir, true, 11, 0x7af0ff)
  }

  private onDash(): void {
    this.audio.dash()
    if (this.player) {
      this.vfx.afterimage(this.player.visual, 0x6fe7ff)
      this.vfx.afterimage(this.player.visual, 0xffc46a)
    }
  }

  private onShockwave(): void {
    const player = this.player
    const boss = this.boss
    if (!player) return
    this.audio.shockwave()
    this.vfx.shockwave(player.position)
    this.cam.addShake(0.28)
    this.hud.showCallout('废土震荡波', 0.7)
    const radius = 6.4
    for (let i = this.vfx.projectiles.length - 1; i >= 0; i--) {
      const p = this.vfx.projectiles[i]
      if (p.fromPlayer) continue
      if (dist2(p.mesh.position.x, p.mesh.position.z, player.position.x, player.position.z) < radius ** 2) {
        this.vfx.removeProjectile(i)
      }
    }
    if (boss instanceof SwarmBoss) {
      const killed = boss.shockwave(player.position.x, player.position.z, radius)
      if (killed > 0) {
        player.addEnergy(10 * killed)
        this.hud.showCallout('无人机击破 · 核心暴露', 0.9)
      }
    }
    if (boss?.alive && dist2(player.position.x, player.position.z, boss.position.x, boss.position.z) < (radius + boss.radius) ** 2) {
      this.applyBossDamage(boss, player, 22, player.position.x, player.position.z, true, 6)
    }
    this.hitPropsNear(player.position.x, player.position.z, radius, 18, player)
  }

  private playBossCues(boss: FightBoss): void {
    if (boss instanceof SwarmBoss) {
      for (const cue of boss.consumeCues()) {
        if (cue === 'summon') this.audio.summon()
        else if (cue === 'volley') this.audio.volley()
        else if (cue === 'laser') this.audio.laser()
        else this.audio.telegraph()
      }
      return
    }
    if (boss.consumeTelegraph()) this.audio.telegraph()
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

  private resolveMelee(player: Player, boss: FightBoss): void {
    const hit = player.consumeAttackHit()
    if (!hit || !boss.alive) return
    const dx = boss.position.x - player.position.x
    const dz = boss.position.z - player.position.z
    const dist = Math.hypot(dx, dz)
    const facing = Math.sin(player.yaw) * dx + Math.cos(player.yaw) * dz
    if (dist < hit.range + boss.radius && facing > -0.2) {
      this.applyBossDamage(boss, player, hit.damage, player.position.x, player.position.z, hit.combo === 3, hit.combo === 3 ? 10 : 6)
    }
    this.hitPropsNear(player.position.x, player.position.z, hit.range, hit.damage, player)
    this.hitDronesNear(player.position.x + Math.sin(player.yaw) * 1.6, player.position.z + Math.cos(player.yaw) * 1.6, hit.range, hit.damage, player)
  }

  private resolveProjectiles(player: Player, boss: FightBoss): void {
    for (let i = this.vfx.projectiles.length - 1; i >= 0; i--) {
      const p = this.vfx.projectiles[i]
      if (p.fromPlayer && boss.alive) {
        if (dist2(p.mesh.position.x, p.mesh.position.z, boss.position.x, boss.position.z) < (boss.radius + p.radius) ** 2 && p.mesh.position.y < 7) {
          this.applyBossDamage(boss, player, p.damage, player.position.x, player.position.z, false, 4, p.mesh.position)
          this.vfx.removeProjectile(i)
          continue
        }
        if (this.hitDroneAt(p.mesh.position.x, p.mesh.position.y, p.mesh.position.z, p.radius, p.damage, player)) {
          this.vfx.removeProjectile(i)
          continue
        }
      }
      if (!p.fromPlayer && p.contact && player.alive) {
        const dy = Math.abs(p.mesh.position.y - (player.position.y + 1.05))
        if (dist2(p.mesh.position.x, p.mesh.position.z, player.position.x, player.position.z) < (0.55 + p.radius) ** 2 && dy < 1.3) {
          const perfect = player.dashAge < 0.22 || (player.dashTimer > 0 && player.dashAge < 0.28)
          if (perfect) this.triggerPerfect()
          else if (player.takeDamage(p.damage, p.mesh.position.x, p.mesh.position.z)) {
            this.damageTaken += p.damage
            this.hitCount += 1
            this.audio.hurt()
            this.cam.addShake(0.22)
            this.hud.spawnDamage(`-${Math.round(p.damage)}`, player.position.clone().setY(2.1), this.cam.camera, 'hurt')
            this.combo = 0
          }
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

  private resolveBossHits(player: Player, boss: FightBoss): void {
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
          this.hitCount += 1
          this.audio.hurt()
          this.cam.addShake(0.32)
          this.hud.spawnDamage(`-${Math.round(hit.damage)}`, player.position.clone().setY(2.1), this.cam.camera, 'hurt')
          this.combo = 0
        }
      }
    }
  }

  private resolveUltimate(player: Player, boss: FightBoss, raw: number): void {
    if (this.ultimateHits <= 0 || !boss.alive) return
    this.ultimateTick -= raw
    if (this.ultimateTick > 0) return
    this.ultimateTick = 0.12
    this.ultimateHits -= 1
    const dmg = 16
    this.applyBossDamage(boss, player, dmg, player.position.x, player.position.z, true, 0)
    this.vfx.slashArc(player.position, player.yaw + this.ultimateHits * 0.4, 4.2, 0xffe08a)
    this.vfx.impactBurst(boss.position.clone().setY(3.4), 0xffe08a, true)
    this.audio.slash(true)
    this.cam.addShake(0.22)
    this.hitstop = Math.max(this.hitstop, 0.08)
    this.hitPropsNear(boss.position.x, boss.position.z, 6, 20, player)
  }

  private triggerPerfect(): void {
    this.perfectDodges += 1
    this.bulletTime = 1.25
    this.player?.addEnergy(18)
    this.audio.perfect()
    this.hud.flashScreen(0.55)
    this.hud.showCallout('极限闪避！')
    this.hud.setBulletTime(true)
    if (this.player) {
      this.vfx.afterimage(this.player.visual, 0x9af7ff)
      this.vfx.afterimage(this.player.visual, 0xffc46a)
      this.vfx.auraBurst(this.player.position, 0x9af7ff)
    }
    this.cam.addShake(0.14)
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
        const dealt = this.boss.takeDamage(42, false)
        this.hud.spawnDamage(String(dealt), this.boss.position.clone().setY(5), this.cam.camera, 'crit')
        player?.addEnergy(8)
      }
      if (this.player && dist2(prop.x, prop.z, this.player.position.x, this.player.position.z) < 4.2 ** 2) {
        if (this.player.takeDamage(12, prop.x, prop.z)) {
          this.damageTaken += 12
          this.hitCount += 1
          this.hud.spawnDamage('-12', this.player.position.clone().setY(2), this.cam.camera, 'hurt')
        }
      }
      this.explodeCansNear(prop.x, prop.z, 4.5, this.boss)
    } else {
      this.vfx.sparks(new THREE.Vector3(prop.x, 0.8, prop.z), 0xc0b0a0, 8)
      this.audio.hit(true)
    }
  }

  private explodeCansNear(x: number, z: number, radius: number, _boss: FightBoss | null): void {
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
    if (victory) this.audio.victory()
    else this.audio.defeat()
    const next = victory && this.startMode === 'rush' && this.currentBoss !== 'carrier'
    const rank = rankFor(this.fightTime, this.perfectDodges, this.damageTaken, victory)
    saveFightRecords({ rank, time: this.fightTime, combo: this.maxCombo, hits: this.hitCount, victory })
    this.refreshRecords()
    this.hud.showResult({
      victory,
      rank,
      time: this.fightTime,
      dodges: this.perfectDodges,
      combo: this.maxCombo,
      damage: this.damageTaken,
      hits: this.hitCount,
      next,
    })
    this.show('result-screen')
    this.hide('hud')
    this.setTouchVisible(false)
    this.hud.setLowHp(false)
  }

  private beginFight(bossId: BossId, healPlayer: boolean): void {
    this.currentBoss = bossId
    this.fightTime = 0
    this.combo = 0
    this.maxCombo = 0
    this.perfectDodges = 0
    this.damageTaken = 0
    this.hitCount = 0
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
    this.boss = bossId === 'carrier'
      ? new SwarmBoss(this.vfx, this.quality === 'fast')
      : new Boss(bossId, this.vfx, this.assets?.metal ?? null)
    this.scene.add(this.boss.root)
    if (this.quality === 'fast') this.addBlobShadow(this.boss.root, this.boss.radius * 0.85)
    this.mode = 'playing'
    this.hide('title-screen')
    this.hide('pause-screen')
    this.hide('result-screen')
    this.show('hud')
    this.setTouchVisible(true)
    this.clock.getDelta()
    if (this.player && this.boss) this.cam.snap(this.player.position, this.boss.position)
    this.audio.bossRoar()
    const callout = bossId === 'crusher' ? '铁锈重锤手 来袭' : bossId === 'reaper' ? '辐射收割者 来袭' : '蜂群主宰 · 荒原母巢 来袭'
    this.hud.showCallout(callout, 1.4)
  }

  private startSelected(): void {
    this.audio.unlock()
    this.audio.ui()
    if (this.startMode === 'reaper') this.beginFight('reaper', true)
    else if (this.startMode === 'carrier') this.beginFight('carrier', true)
    else this.beginFight('crusher', true)
  }

  private pause(): void {
    if (this.mode !== 'playing') return
    this.mode = 'paused'
    this.input.clearHeld()
    this.audio.chargeStop()
    this.show('pause-screen')
  }

  private resume(): void {
    if (this.mode !== 'paused') return
    this.mode = 'playing'
    this.clock.getDelta()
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
    document.getElementById('btn-next')?.addEventListener('click', () => {
      const nextBoss: BossId = this.currentBoss === 'crusher' ? 'reaper' : 'carrier'
      this.beginFight(nextBoss, false)
    })
    document.getElementById('btn-result-title')?.addEventListener('click', () => this.toTitle())
    document.getElementById('btn-mute')?.addEventListener('click', () => {
      this.audio.unlock()
      this.hud.setMuted(this.audio.toggleMute())
    })
    document.getElementById('btn-help')?.addEventListener('click', () => this.showOnboarding())
    document.getElementById('btn-help-hud')?.addEventListener('click', () => this.showOnboarding())
    document.getElementById('btn-onboard-close')?.addEventListener('click', () => this.hideOnboarding())
  }

  private maybeShowOnboarding(): void {
    try {
      if (localStorage.getItem('wasteland-boss-rush-onboarded') === '1') return
    } catch {
      /* private mode */
    }
    this.showOnboarding()
  }

  private showOnboarding(): void {
    const mobile = isTouchDevice()
    document.getElementById('onboard-desktop')?.classList.toggle('hidden', mobile)
    document.getElementById('onboard-mobile')?.classList.toggle('hidden', !mobile)
    this.show('onboard-screen')
  }

  private hideOnboarding(): void {
    this.hide('onboard-screen')
    try {
      localStorage.setItem('wasteland-boss-rush-onboarded', '1')
    } catch {
      /* private mode */
    }
  }

  private toTitle(): void {
    this.mode = 'title'
    this.hide('pause-screen')
    this.hide('result-screen')
    this.hide('hud')
    this.show('title-screen')
    this.setTouchVisible(false)
    this.hud.setLowHp(false)
    this.refreshRecords()
    this.player?.reset(true)
    if (this.boss) {
      this.boss.dispose()
      this.scene.remove(this.boss.root)
    }
    this.boss = new Boss('crusher', this.vfx, this.assets?.metal ?? null)
    this.scene.add(this.boss.root)
    if (this.arena) resetProps(this.arena.props)
    this.vfx.clearCombat()
  }

  private addColliderRing(parent: THREE.Object3D): void {
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.42, 0.52, 28),
      new THREE.MeshBasicMaterial({ color: 0x7af0ff, transparent: true, opacity: 0.85, side: THREE.DoubleSide, depthWrite: false }),
    )
    ring.rotation.x = -Math.PI / 2
    ring.position.y = 0.03
    ring.name = 'collider-ring'
    parent.add(ring)
  }

  private addBlobShadow(parent: THREE.Object3D, radius: number): void {
    if (parent.getObjectByName('blob-shadow')) return
    const blob = new THREE.Mesh(
      new THREE.CircleGeometry(radius, 18),
      new THREE.MeshBasicMaterial({ color: 0x1a100c, transparent: true, opacity: 0.38, depthWrite: false }),
    )
    blob.rotation.x = -Math.PI / 2
    blob.position.y = 0.025
    blob.name = 'blob-shadow'
    parent.add(blob)
  }

  private show(id: string): void {
    document.getElementById(id)?.classList.remove('hidden')
  }

  private hide(id: string): void {
    document.getElementById(id)?.classList.add('hidden')
  }

  private setupBloom(): void {
    if (this.quality !== 'high') {
      this.composer = null
      this.bloom = null
      return
    }
    const composer = new EffectComposer(this.renderer)
    composer.addPass(new RenderPass(this.scene, this.cam.camera))
    this.bloom = new UnrealBloomPass(new THREE.Vector2(window.innerWidth, window.innerHeight), 0.1, 0.28, 0.92)
    composer.addPass(this.bloom)
    composer.addPass(new OutputPass())
    this.composer = composer
  }

  private setQuality(tier: QualityTier): void {
    this.quality = tier
    this.renderer.setPixelRatio(pixelRatioCap(tier))
    this.renderer.shadowMap.enabled = tier !== 'fast'
    this.renderer.shadowMap.type = tier === 'fast' ? THREE.BasicShadowMap : THREE.PCFSoftShadowMap
    if (this.arena) {
      this.arena.sun.shadow.mapSize.set(shadowMapSize(tier), shadowMapSize(tier))
      this.arena.sun.shadow.map?.dispose()
      this.arena.sun.shadow.map = null
    }
    this.setupBloom()
    this.vfx.setQuality(tier)
    this.onResize()
  }

  private maybeEnterShowcase(): void {
    if (!wantsDebugApi()) return
    if (new URLSearchParams(window.location.search).get('showcase') !== '1') return
    if (!this.assets || !this.boss) return
    this.showcase = true
    this.hide('title-screen')
    this.hide('hud')
    this.showcaseBoss = new Boss('reaper', this.vfx, this.assets.metal)
    this.scene.add(this.showcaseBoss.root)
    this.player && (this.player.root.visible = false)
  }

  private watchFrameTime(dt: number): void {
    if (this.quality === 'fast' || dt > 0.25) return
    this.perfSum += dt
    this.perfCount += 1
    const now = performance.now()
    if (this.perfSince === 0) this.perfSince = now
    if (now - this.perfSince > 3000 && this.perfCount > 40) {
      if (this.perfSum / this.perfCount > 1 / 40) this.setQuality('fast')
      this.perfSum = 0
      this.perfCount = 0
      this.perfSince = now
    }
  }

  private onResize = (): void => {
    this.renderer.setPixelRatio(pixelRatioCap(this.quality))
    this.renderer.setSize(window.innerWidth, window.innerHeight)
    this.composer?.setSize(window.innerWidth, window.innerHeight)
    this.cam.resize(window.innerWidth / window.innerHeight)
    this.updateOrientationPrompt()
  }

  private onVisibility = (): void => {
    if (document.hidden) this.pause()
    else this.clock.getDelta()
  }

  private onWindowBlur = (): void => {
    this.pause()
  }

  private onWindowFocus = (): void => {
    this.clock.getDelta()
  }

  private applyBossDamage(
    boss: FightBoss,
    player: Player,
    amount: number,
    fromX: number,
    fromZ: number,
    heavy: boolean,
    energy: number,
    point?: THREE.Vector3,
  ): void {
    const core = boss.isCoreHit(fromX, fromZ, point)
    const dealt = boss.takeDamage(amount, core)
    if (energy) player.addEnergy(core ? energy + 4 : energy)
    this.registerCombo()
    if (core) {
      this.audio.coreHit()
      this.vfx.sparks(boss.coreWorldPosition().clone(), 0xfff1a0, 16)
      this.hud.spawnDamage(`弱点 ${dealt}`, boss.coreWorldPosition().clone().setY(boss.coreWorldPosition().y + 0.6), this.cam.camera, 'core')
      this.hud.showCallout('核心命中', 0.55)
      this.vfx.impactBurst(boss.coreWorldPosition().clone(), 0xfff1a0, true)
      this.cam.addShake(heavy ? 0.34 : 0.24)
      this.hitstop = heavy ? 0.12 : 0.09
    } else {
      this.audio.hit(!point)
      this.vfx.impactBurst((point ?? boss.position.clone().setY(3.2)).clone(), point ? 0x9af0ff : 0xffd0a0, heavy)
      this.hud.spawnDamage(String(dealt), (point ?? boss.position.clone().setY(5.2)).clone(), this.cam.camera, heavy ? 'crit' : 'normal')
      this.cam.addShake(heavy ? 0.3 : 0.16)
      this.hitstop = heavy ? 0.1 : 0.055
    }
  }

  private refreshRecords(): void {
    const el = document.getElementById('title-records')
    if (el) el.textContent = formatRecordsLine(loadRecords(), formatTime)
  }

  private setTouchVisible(on: boolean): void {
    const root = document.getElementById('touch-controls')
    if (!root) return
    root.classList.toggle('hidden', !(on && isTouchDevice()))
    document.body.classList.toggle('touch-play', on && isTouchDevice())
  }

  private updateOrientationPrompt(): void {
    const prompt = document.getElementById('orient-prompt')
    if (!prompt) return
    const portrait = window.innerHeight > window.innerWidth
    const show = isTouchDevice() && portrait
    prompt.classList.toggle('hidden', !show)
  }

  private setupTouchUi(): void {
    document.body.classList.toggle('touch-device', isTouchDevice())
    this.updateOrientationPrompt()
    window.addEventListener('orientationchange', this.updateOrientationPrompt)
    if (!isTouchDevice()) return

    const stick = document.getElementById('joystick')
    const knob = document.getElementById('joystick-knob')
    if (stick && knob) {
      let active: number | null = null
      const setFromEvent = (e: PointerEvent) => {
        const rect = stick.getBoundingClientRect()
        const cx = rect.left + rect.width / 2
        const cy = rect.top + rect.height / 2
        let dx = e.clientX - cx
        let dy = e.clientY - cy
        const max = rect.width * 0.38
        const len = Math.hypot(dx, dy)
        if (len > max) {
          dx = (dx / len) * max
          dy = (dy / len) * max
        }
        knob.style.transform = `translate(${dx}px, ${dy}px)`
        this.input.setTouchAxis(dx / max, -dy / max)
      }
      const clear = () => {
        active = null
        knob.style.transform = 'translate(0px, 0px)'
        this.input.setTouchAxis(0, 0)
      }
      stick.addEventListener('pointerdown', (e) => {
        e.preventDefault()
        active = e.pointerId
        stick.setPointerCapture(e.pointerId)
        setFromEvent(e)
      })
      stick.addEventListener('pointermove', (e) => {
        if (active !== e.pointerId) return
        setFromEvent(e)
      })
      stick.addEventListener('pointerup', clear)
      stick.addEventListener('pointercancel', clear)
    }

    const hold = (id: string, code: string) => {
      const btn = document.getElementById(id)
      if (!btn) return
      const down = (e: Event) => {
        e.preventDefault()
        this.input.press(code)
        btn.classList.add('held')
      }
      const up = (e: Event) => {
        e.preventDefault()
        this.input.release(code)
        btn.classList.remove('held')
      }
      btn.addEventListener('pointerdown', down)
      btn.addEventListener('pointerup', up)
      btn.addEventListener('pointercancel', up)
    }
    hold('btn-touch-attack', 'KeyJ')
    hold('btn-touch-dodge', 'ShiftLeft')
    hold('btn-touch-jump', 'Space')
    hold('btn-touch-bolt', 'KeyK')
    hold('btn-touch-ult', 'KeyE')
    hold('btn-touch-shock', 'KeyF')
  }

  private hitDronesNear(x: number, z: number, range: number, damage: number, player: Player): void {
    const boss = this.boss
    if (!(boss instanceof SwarmBoss)) return
    for (const drone of boss.droneTargets()) {
      if (dist2(x, z, drone.x, drone.z) < (range + drone.radius) ** 2) {
        this.rewardDroneKill(boss.damageDrone(drone.index, damage), player, drone)
      }
    }
  }

  private hitDroneAt(x: number, y: number, z: number, radius: number, damage: number, player: Player): boolean {
    const boss = this.boss
    if (!(boss instanceof SwarmBoss)) return false
    for (const drone of boss.droneTargets()) {
      if (dist2(x, z, drone.x, drone.z) < (drone.radius + radius) ** 2 && Math.abs(y - drone.y) < 1.2) {
        this.rewardDroneKill(boss.damageDrone(drone.index, damage), player, drone)
        return true
      }
    }
    return false
  }

  private rewardDroneKill(killed: boolean, player: Player, drone: { x: number; y: number; z: number }): void {
    this.audio.hit(true)
    this.hud.spawnDamage(killed ? '击破' : '命中', new THREE.Vector3(drone.x, drone.y + 0.6, drone.z), this.cam.camera, killed ? 'crit' : 'normal')
    if (!killed) return
    player.addEnergy(14)
    this.hud.showCallout('无人机击破 · 核心暴露', 0.8)
  }

  private exposeDebug(): void {
    if (!wantsDebugApi()) {
      delete window.__WASTELAND__
      return
    }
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
      closeup: (on: boolean) => {
        this.closeup = on
      },
      probe: () => {
        const player = this.player
        if (!player) return {}
        const box = new THREE.Box3()
        player.visual.traverse((obj) => {
          const mesh = obj as THREE.Mesh
          if (mesh.isMesh && (mesh.name === 'PlayerSkinned' || mesh.name === 'Player')) box.setFromObject(mesh)
        })
        if (box.isEmpty()) box.setFromObject(player.visual)
        const center = box.getCenter(new THREE.Vector3())
        const skinCenter = new THREE.Vector3()
        let skinCount = 0
        let skinMinY = Infinity
        player.visual.traverse((obj) => {
          const mesh = obj as THREE.SkinnedMesh
          if (!mesh.isMesh || (mesh.name !== 'PlayerSkinned' && mesh.name !== 'Player')) return
          const pos = mesh.geometry.getAttribute('position')
          const step = Math.max(1, Math.floor(pos.count / 400))
          const v = new THREE.Vector3()
          for (let i = 0; i < pos.count; i += step) {
            if (mesh.isSkinnedMesh) mesh.getVertexPosition(i, v)
            else v.fromBufferAttribute(pos, i)
            mesh.localToWorld(v)
            skinCenter.add(v)
            skinMinY = Math.min(skinMinY, v.y)
            skinCount += 1
          }
        })
        if (skinCount) skinCenter.multiplyScalar(1 / skinCount)
        const foot = new THREE.Vector3()
        player.visual.getWorldPosition(foot)
        return {
          collider: { x: player.position.x, y: player.position.y, z: player.position.z },
          visualCenter: { x: center.x, y: center.y, z: center.z },
          skinCenter: { x: skinCenter.x, y: skinCenter.y, z: skinCenter.z },
          skinLateral: Math.hypot(skinCenter.x - player.position.x, skinCenter.z - player.position.z),
          skinMinY,
          visualRoot: { x: foot.x, y: foot.y, z: foot.z },
          lateral: Math.hypot(center.x - player.position.x, center.z - player.position.z),
          boxMinY: box.min.y,
          yaw: player.yaw,
          camYaw: this.cam.yaw,
          skinned: (() => {
            let info: Record<string, unknown> | null = null
            player.visual.traverse((obj) => {
              const mesh = obj as THREE.SkinnedMesh
              if (!mesh.isSkinnedMesh || info) return
              const hips = mesh.skeleton.bones[0]
              const v = new THREE.Vector3()
              mesh.getVertexPosition(0, v)
              mesh.localToWorld(v)
              info = {
                meshPos: mesh.position.toArray(),
                meshWorld: mesh.getWorldPosition(new THREE.Vector3()).toArray(),
                bindPos: mesh.bindMatrix.elements.slice(12, 15),
                hipsWorld: hips.getWorldPosition(new THREE.Vector3()).toArray(),
                hipsRot: [hips.rotation.x, hips.rotation.y, hips.rotation.z],
                vertex0: v.toArray(),
                parent: mesh.parent?.name || mesh.parent?.type,
              }
            })
            return info
          })(),
        }
      },
      perf: () => ({
        quality: this.quality,
        calls: this.renderer.info.render.calls,
        triangles: this.renderer.info.render.triangles,
        geometries: this.renderer.info.memory.geometries,
        renderMs: this.renderMs,
        dpr: this.renderer.getPixelRatio(),
        shadows: this.renderer.shadowMap.enabled,
        composer: this.composer != null,
        frameMs: this.frames > 1 ? (this.time / Math.max(1, this.frames)) * 1000 : 0,
      }),
      finish: (victory: boolean) => {
        if (this.player && !victory) {
          this.player.alive = false
          this.player.deathTime = 1.4
          this.player.hp = 0
        }
        this.finish(victory)
      },
      pose: (name: string) => {
        const player = this.player
        if (!player) return
        player.debugHold = true
        player.alive = true
        player.grounded = true
        player.position.y = 0
        player.action = 'idle'
        player.attackTimer = 0
        player.dashTimer = 0
        player.hurtTimer = 0
        player.invuln = 0
        player.landSquash = 0
        player.vy = 0
        player.moveSpeed = 0
        if (name === 'idle') {
          player.action = 'idle'
          player.moveSpeed = 0
        } else if (name === 'run') {
          player.action = 'move'
          player.moveSpeed = 8.4
          player.stride = 1.7
        } else if (name === 'combo1' || name === 'combo2' || name === 'combo3') {
          player.action = 'attack'
          player.combo = name === 'combo1' ? 1 : name === 'combo2' ? 2 : 3
          player.attackTimer = player.combo === 3 ? 0.16 : 0.12
        } else if (name === 'dodge') {
          player.action = 'dash'
          player.dashTimer = 0.1
          player.dashAge = 0.08
        } else if (name === 'hurt') {
          player.action = 'hurt'
          player.hurtTimer = 0.2
          player.invuln = 0.5
        } else if (name === 'jump') {
          player.grounded = false
          player.vy = 4
          player.position.y = 0.8
        } else if (name === 'land') {
          player.grounded = true
          player.landSquash = 1
        } else if (name === 'death') {
          player.alive = false
          player.action = 'dead'
          player.deathTime = 1.05
          player.hp = 0
        }
        for (let i = 0; i < 8; i++) player.update(0.05, this.input, this.camYaw(), 0, 0, false)
        this.frame(0.016, true)
      },
    }
  }
}
