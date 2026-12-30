import * as THREE from 'three'
import { formatTime } from './math'

export class Hud {
  readonly damageLayer: HTMLElement
  private bossFill = document.getElementById('boss-hp-fill')!
  private bossText = document.getElementById('boss-hp-text')!
  private bossName = document.getElementById('boss-name')!
  private bossPhase = document.getElementById('boss-phase')!
  private stageLabel = document.getElementById('stage-label')!
  private hpFill = document.getElementById('hp-fill')!
  private hpText = document.getElementById('hp-text')!
  private staminaFill = document.getElementById('stamina-fill')!
  private staminaText = document.getElementById('stamina-text')!
  private energyFill = document.getElementById('energy-fill')!
  private energyText = document.getElementById('energy-text')!
  private energyBar = document.querySelector('.bar.energy')!
  private combo = document.getElementById('combo')!
  private comboCount = document.getElementById('combo-count')!
  private callout = document.getElementById('callout')!
  private flash = document.getElementById('flash')!
  private vignette = document.getElementById('vignette')!
  private veil = document.getElementById('bullet-veil')!
  private muteBtn = document.getElementById('btn-mute')!
  private calloutTimer = 0
  private flashTimer = 0

  constructor() {
    this.damageLayer = document.getElementById('damage-layer')!
  }

  setBoss(name: string, stage: string, phase: string, rage: boolean, hp: number, maxHp: number): void {
    this.bossName.textContent = name
    this.stageLabel.textContent = stage
    this.bossPhase.textContent = phase
    this.bossPhase.classList.toggle('rage', rage)
    const pct = Math.max(0, hp / maxHp)
    this.bossFill.style.width = `${pct * 100}%`
    this.bossText.textContent = `${Math.ceil(pct * 100)}%`
  }

  setPlayer(hp: number, maxHp: number, stamina: number, energy: number): void {
    this.hpFill.style.width = `${(hp / maxHp) * 100}%`
    this.hpText.textContent = `${Math.ceil(hp)}`
    this.staminaFill.style.width = `${stamina}%`
    this.staminaText.textContent = `${Math.ceil(stamina)}`
    this.energyFill.style.width = `${energy}%`
    this.energyText.textContent = `${Math.floor(energy)}%`
    this.energyBar.classList.toggle('ready', energy >= 100)
  }

  setCombo(count: number): void {
    if (count >= 2) {
      this.combo.classList.remove('hidden')
      this.comboCount.textContent = String(count)
    } else {
      this.combo.classList.add('hidden')
    }
  }

  showCallout(text: string, seconds = 0.9): void {
    this.callout.textContent = text
    this.callout.classList.remove('hidden')
    this.calloutTimer = seconds
  }

  flashScreen(amount = 0.7): void {
    this.flash.style.opacity = String(amount)
    this.flashTimer = 0.12
  }

  setHurt(on: boolean): void {
    this.vignette.classList.toggle('hurt', on)
  }

  setBulletTime(on: boolean): void {
    this.veil.classList.toggle('on', on)
  }

  setMuted(muted: boolean): void {
    this.muteBtn.textContent = muted ? '音效关' : '音效开'
    this.muteBtn.setAttribute('aria-pressed', muted ? 'true' : 'false')
  }

  setSkill(cooldown: number, max = 9): void {
    const ready = cooldown <= 0
    const label = ready ? '震荡 F' : `${cooldown.toFixed(1)}s`
    const fill = ready ? 100 : Math.max(0, (1 - cooldown / max) * 100)
    for (const id of ['skill-hud', 'btn-touch-shock']) {
      const el = document.getElementById(id)
      if (!el) continue
      el.classList.toggle('cooling', !ready)
      el.classList.toggle('ready', ready)
      const text = el.querySelector('.skill-label')
      if (text) text.textContent = id === 'btn-touch-shock' ? (ready ? '震荡' : `${Math.ceil(cooldown)}`) : label
      const bar = el.querySelector('.skill-fill') as HTMLElement | null
      if (bar) bar.style.width = `${fill}%`
    }
  }

  setLowHp(on: boolean): void {
    this.vignette.classList.toggle('lowhp', on)
  }

  spawnDamage(text: string, world: THREE.Vector3, camera: THREE.Camera, kind: 'normal' | 'crit' | 'hurt' | 'heal' | 'core' = 'normal'): void {
    const v = world.clone().project(camera)
    if (v.z > 1) return
    const el = document.createElement('div')
    el.className = `dmg ${kind === 'normal' ? '' : kind}`
    el.textContent = text
    el.style.left = `${(v.x * 0.5 + 0.5) * window.innerWidth}px`
    el.style.top = `${(-v.y * 0.5 + 0.5) * window.innerHeight}px`
    this.damageLayer.appendChild(el)
    window.setTimeout(() => el.remove(), 800)
  }

  update(dt: number): void {
    if (this.calloutTimer > 0) {
      this.calloutTimer -= dt
      if (this.calloutTimer <= 0) this.callout.classList.add('hidden')
    }
    if (this.flashTimer > 0) {
      this.flashTimer -= dt
      this.flash.style.opacity = String(Math.max(0, this.flashTimer / 0.12) * 0.7)
    }
  }

  showResult(opts: {
    victory: boolean
    rank: string
    time: number
    dodges: number
    combo: number
    damage: number
    hits: number
    next: boolean
  }): void {
    document.getElementById('result-eyebrow')!.textContent = opts.victory ? '首领击破' : '幸存者倒下'
    document.getElementById('result-title')!.textContent = opts.victory ? '胜利' : '败北'
    document.getElementById('result-rank')!.textContent = opts.rank
    document.getElementById('stat-time')!.textContent = formatTime(opts.time)
    document.getElementById('stat-hits')!.textContent = String(opts.hits)
    document.getElementById('stat-dodge')!.textContent = String(opts.dodges)
    document.getElementById('stat-combo')!.textContent = String(opts.combo)
    document.getElementById('stat-damage')!.textContent = String(Math.round(opts.damage))
    document.getElementById('btn-next')!.classList.toggle('hidden', !opts.next)
    document.getElementById('btn-retry')!.classList.toggle('primary-btn', !opts.next)
  }
}

export function rankFor(time: number, dodges: number, damageTaken: number, victory: boolean): string {
  if (!victory) return 'C'
  let score = 100
  score -= Math.max(0, time - 70) * 0.6
  score -= damageTaken * 0.35
  score += dodges * 4
  if (score >= 92) return 'S'
  if (score >= 75) return 'A'
  if (score >= 55) return 'B'
  return 'C'
}
