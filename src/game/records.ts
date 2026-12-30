export interface FightRecords {
  bestRank: string
  fastestClear: number | null
  highestCombo: number
  fewestHits: number | null
}

const KEY = 'wasteland-boss-rush-records'
const RANK_ORDER = ['S', 'A', 'B', 'C']

const EMPTY: FightRecords = {
  bestRank: '—',
  fastestClear: null,
  highestCombo: 0,
  fewestHits: null,
}

function rankValue(rank: string): number {
  const i = RANK_ORDER.indexOf(rank)
  return i === -1 ? 99 : i
}

export function loadRecords(): FightRecords {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return { ...EMPTY }
    const parsed = JSON.parse(raw) as Partial<FightRecords>
    return {
      bestRank: typeof parsed.bestRank === 'string' ? parsed.bestRank : '—',
      fastestClear: typeof parsed.fastestClear === 'number' ? parsed.fastestClear : null,
      highestCombo: typeof parsed.highestCombo === 'number' ? parsed.highestCombo : 0,
      fewestHits: typeof parsed.fewestHits === 'number' ? parsed.fewestHits : null,
    }
  } catch {
    return { ...EMPTY }
  }
}

export function saveFightRecords(opts: {
  rank: string
  time: number
  combo: number
  hits: number
  victory: boolean
}): FightRecords {
  const current = loadRecords()
  const next: FightRecords = { ...current }
  if (opts.combo > next.highestCombo) next.highestCombo = opts.combo
  if (opts.victory) {
    if (next.bestRank === '—' || rankValue(opts.rank) < rankValue(next.bestRank)) {
      next.bestRank = opts.rank
    }
    if (next.fastestClear == null || opts.time < next.fastestClear) {
      next.fastestClear = opts.time
    }
    if (next.fewestHits == null || opts.hits < next.fewestHits) {
      next.fewestHits = opts.hits
    }
  } else if (next.bestRank === '—') {
    next.bestRank = opts.rank
  }
  try {
    localStorage.setItem(KEY, JSON.stringify(next))
  } catch {
    /* private mode / quota */
  }
  return next
}

export function formatRecordsLine(records: FightRecords, formatTime: (s: number) => string): string {
  const time = records.fastestClear == null ? '—' : formatTime(records.fastestClear)
  const combo = records.highestCombo > 0 ? String(records.highestCombo) : '—'
  const hits = records.fewestHits == null ? '—' : String(records.fewestHits)
  return `最佳评级 ${records.bestRank}  ·  最快通关 ${time}  ·  最少受击 ${hits}  ·  最高连击 ${combo}`
}
