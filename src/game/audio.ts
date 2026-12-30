export class GameAudio {
  muted = false
  private ctx: AudioContext | null = null
  private master: GainNode | null = null
  private wind: { stop: () => void } | null = null
  private chargeOsc: OscillatorNode | null = null
  private chargeGain: GainNode | null = null

  unlock(): void {
    if (!this.ctx) {
      const ctx = new AudioContext()
      const master = ctx.createGain()
      master.gain.value = this.muted ? 0 : 0.7
      master.connect(ctx.destination)
      this.ctx = ctx
      this.master = master
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume()
    if (!this.wind) this.startWind()
  }

  setMuted(muted: boolean): void {
    this.muted = muted
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(muted ? 0 : 0.7, this.ctx.currentTime, 0.03)
    }
  }

  toggleMute(): boolean {
    this.setMuted(!this.muted)
    return this.muted
  }

  slash(heavy = false): void {
    this.noiseSweep(heavy ? 180 : 420, heavy ? 0.16 : 0.1, heavy ? 0.22 : 0.14, heavy ? 900 : 1800)
  }

  hit(metal = true): void {
    this.tone(metal ? 180 : 140, 0.08, 'square', 0.12)
    this.noiseSweep(90, 0.09, 0.18, 600)
  }

  coreHit(): void {
    this.tone(880, 0.12, 'triangle', 0.12, 1320)
    this.tone(220, 0.16, 'sine', 0.1, 90)
    this.noiseSweep(1400, 0.1, 0.12, 420)
  }

  shoot(): void {
    this.tone(640, 0.08, 'sawtooth', 0.08, 220)
    this.noiseSweep(300, 0.07, 0.08, 1400)
  }

  dash(): void {
    this.noiseSweep(700, 0.14, 0.12, 2400)
    this.tone(240, 0.12, 'sine', 0.06, 80)
  }

  perfect(): void {
    this.tone(90, 0.35, 'sine', 0.2, 40)
    this.tone(520, 0.18, 'triangle', 0.1, 180)
    this.noiseSweep(200, 0.25, 0.1, 800)
  }

  jump(): void {
    this.tone(280, 0.08, 'sine', 0.05, 420)
  }

  land(): void {
    this.noiseSweep(80, 0.08, 0.1, 240)
  }

  explode(): void {
    this.noiseSweep(60, 0.45, 0.38, 280)
    this.tone(70, 0.4, 'sawtooth', 0.16, 30)
  }

  hurt(): void {
    this.tone(160, 0.16, 'square', 0.1, 70)
  }

  chargeStart(): void {
    if (!this.ctx || !this.master || this.chargeOsc) return
    const osc = this.ctx.createOscillator()
    const gain = this.ctx.createGain()
    osc.type = 'sawtooth'
    osc.frequency.value = 90
    gain.gain.value = 0.0001
    osc.connect(gain)
    gain.connect(this.master)
    osc.start()
    gain.gain.exponentialRampToValueAtTime(0.05, this.ctx.currentTime + 0.12)
    this.chargeOsc = osc
    this.chargeGain = gain
  }

  chargeStop(): void {
    if (!this.ctx || !this.chargeOsc || !this.chargeGain) return
    const now = this.ctx.currentTime
    this.chargeGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.08)
    this.chargeOsc.stop(now + 0.1)
    this.chargeOsc = null
    this.chargeGain = null
  }

  ultimate(): void {
    this.tone(60, 0.5, 'sawtooth', 0.18, 28)
    this.tone(420, 0.28, 'triangle', 0.12, 90)
    this.noiseSweep(120, 0.4, 0.22, 1600)
  }

  bossRoar(): void {
    this.tone(70, 0.45, 'sawtooth', 0.14, 40)
    this.noiseSweep(50, 0.35, 0.16, 200)
  }

  telegraph(): void {
    this.tone(140, 0.16, 'square', 0.06, 90)
    this.tone(420, 0.1, 'triangle', 0.04, 260)
  }

  summon(): void {
    this.tone(180, 0.22, 'sawtooth', 0.08, 520)
    this.noiseSweep(900, 0.18, 0.1, 240)
  }

  volley(): void {
    this.tone(760, 0.08, 'sawtooth', 0.07, 240)
    this.noiseSweep(1200, 0.1, 0.1, 400)
  }

  laser(): void {
    this.tone(90, 0.28, 'sawtooth', 0.08, 40)
    this.tone(640, 0.2, 'triangle', 0.06, 180)
  }

  shockwave(): void {
    this.tone(70, 0.28, 'sine', 0.16, 28)
    this.tone(320, 0.18, 'triangle', 0.1, 80)
    this.noiseSweep(180, 0.24, 0.2, 1400)
  }

  victory(): void {
    this.tone(392, 0.16, 'triangle', 0.1, 392)
    this.tone(523, 0.18, 'triangle', 0.1, 523)
    this.tone(659, 0.28, 'triangle', 0.12, 784)
  }

  defeat(): void {
    this.tone(196, 0.28, 'sawtooth', 0.1, 110)
    this.tone(146, 0.4, 'sine', 0.08, 70)
  }

  ui(): void {
    this.tone(480, 0.06, 'triangle', 0.05, 320)
  }

  private startWind(): void {
    if (!this.ctx || !this.master) return
    const buffer = this.noiseBuffer(2)
    const src = this.ctx.createBufferSource()
    src.buffer = buffer
    src.loop = true
    const filter = this.ctx.createBiquadFilter()
    filter.type = 'bandpass'
    filter.frequency.value = 380
    filter.Q.value = 0.6
    const gain = this.ctx.createGain()
    gain.gain.value = 0.045
    src.connect(filter)
    filter.connect(gain)
    gain.connect(this.master)
    src.start()
    this.wind = {
      stop: () => {
        try { src.stop() } catch { /* already stopped */ }
      },
    }
  }

  private tone(freq: number, dur: number, type: OscillatorType, vol: number, endFreq?: number): void {
    if (!this.ctx || !this.master) return
    const osc = this.ctx.createOscillator()
    const gain = this.ctx.createGain()
    osc.type = type
    osc.frequency.setValueAtTime(freq, this.ctx.currentTime)
    if (endFreq) osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), this.ctx.currentTime + dur)
    gain.gain.setValueAtTime(vol, this.ctx.currentTime)
    gain.gain.exponentialRampToValueAtTime(0.0001, this.ctx.currentTime + dur)
    osc.connect(gain)
    gain.connect(this.master)
    osc.start()
    osc.stop(this.ctx.currentTime + dur + 0.02)
  }

  private noiseSweep(freq: number, dur: number, vol: number, endFreq: number): void {
    if (!this.ctx || !this.master) return
    const src = this.ctx.createBufferSource()
    src.buffer = this.noiseBuffer(dur + 0.05)
    const filter = this.ctx.createBiquadFilter()
    filter.type = 'bandpass'
    filter.frequency.setValueAtTime(freq, this.ctx.currentTime)
    filter.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), this.ctx.currentTime + dur)
    const gain = this.ctx.createGain()
    gain.gain.setValueAtTime(vol, this.ctx.currentTime)
    gain.gain.exponentialRampToValueAtTime(0.0001, this.ctx.currentTime + dur)
    src.connect(filter)
    filter.connect(gain)
    gain.connect(this.master)
    src.start()
    src.stop(this.ctx.currentTime + dur + 0.02)
  }

  private noiseBuffer(seconds: number): AudioBuffer {
    const ctx = this.ctx!
    const length = Math.floor(ctx.sampleRate * seconds)
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate)
    const data = buffer.getChannelData(0)
    for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1
    return buffer
  }
}
