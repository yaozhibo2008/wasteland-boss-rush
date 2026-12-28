export interface FightRecords {
  bestRank: string
  fastestClear: number | null
  highestCombo: number
}

const KEY = 'wasteland-boss-rush-records'
const RANK_ORDER = ['S', 'A', 'B', 'C']

const EMPTY: FightRecords = {
  bestRank: '—',
  fastestClear: null,
  highestCombo: 0,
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
    }
  } catch {
    return { ...EMPTY }
  }
}

export function saveFightRecords(opts: {
  rank: string
  time: number
  combo: number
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
  return `最佳评级 ${records.bestRank}  ·  最快通关 ${time}  ·  最高连击 ${combo}`
}
