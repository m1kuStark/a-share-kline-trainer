export const QUOTE_COOLDOWN_MS = 90_000
export const QUOTE_SHOW_MS = 6000
export const GREETING_DELAY_MS = 1200
export const GREETING_SHOW_MS = 7000

export const GREETING_TAILS: readonly string[] = [
  '又来练盘了，今天也慢慢来。',
  '今天想练哪只票？',
  '训练器已就位，陪你一段。',
  '先喝口水，再开始也不迟。',
  '行情每天都在，练一会儿就好。',
  '今天也把节奏放慢一点。',
  '有什么想复盘的，慢慢看。',
  '欢迎回来，老朋友。',
]

export function startupGreeting(hour: number, tails = GREETING_TAILS, random = Math.random): string {
  const prefix = hour < 5 || hour >= 23 ? '夜深了' : hour < 11 ? '早上好' : hour < 13 ? '中午好' : hour < 18 ? '下午好' : '晚上好'
  const tail = tails[Math.floor(random() * tails.length)]
  return tail ? `${prefix}，${tail}` : prefix
}

export function createQuotePicker(quotes: readonly string[], random = Math.random): () => string {
  const pool = [...new Set(quotes)]
  if (!pool.length) throw new RangeError('语录袋不能为空')
  let bag: string[] = [], index = 0, last: string | undefined
  const swap = (i: number, j: number) => { [bag[i], bag[j]] = [bag[j]!, bag[i]!] }
  return () => {
    if (index === bag.length) {
      bag = [...pool]
      for (let i = bag.length - 1; i > 0; i--) swap(i, Math.floor(random() * (i + 1)))
      if (bag.length > 1 && bag[0] === last) swap(0, 1 + Math.floor(random() * (bag.length - 1)))
      index = 0
    }
    last = bag[index++]!
    return last
  }
}

export interface CompanionBubble { kind: 'greeting' | 'companion' | 'pat' | 'stroke' | 'training'; text: string; id: number; expression?: 'neutral' | 'happy' | 'thanks' | 'concerned' | 'excited' | 'calm' }

// 只在成功推进时检查，不用定时器追发。慢练不必凑次数，连推也留够读完一句的时间。
export function trainingLineDue(now: number, lastSpoken: number, advances: number): boolean {
  return now - lastSpoken >= (advances >= 8 ? 20_000 : 45_000)
}
