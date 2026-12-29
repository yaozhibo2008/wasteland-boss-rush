export type QualityTier = 'high' | 'fast'

export function isTouchDevice(): boolean {
  if (typeof window === 'undefined') return false
  const coarse = window.matchMedia?.('(pointer: coarse)').matches ?? false
  const touchStart = 'ontouchstart' in window
  const points = navigator.maxTouchPoints > 0
  return coarse || touchStart || points
}

export function isMobilePerfTarget(): boolean {
  return isTouchDevice() || Math.min(window.innerWidth, window.innerHeight) <= 500
}

export function initialQualityTier(): QualityTier {
  return isMobilePerfTarget() ? 'fast' : 'high'
}

export function pixelRatioCap(tier: QualityTier = initialQualityTier()): number {
  if (tier === 'fast') return Math.min(window.devicePixelRatio || 1, 1.25)
  return Math.min(window.devicePixelRatio || 1, 1.75)
}

export function shadowMapSize(tier: QualityTier = initialQualityTier()): number {
  return tier === 'fast' ? 512 : 2048
}

export function wantsDebugApi(): boolean {
  try {
    return new URLSearchParams(window.location.search).get('debug') === '1'
  } catch {
    return false
  }
}
