import { describe, expect, it, vi } from 'vitest'
import type { AppConfig } from '../src/config.js'

// V14-FORMULA-CTX-01 回归：地域/概念/风格板块名注入 buildStockContext。
//
// 夹具是合成的板块快照（不读本机通达信目录、不读用户训练库），行业目录一律按「不可读」处理，
// 用来钉住「行业目录不可读时这三项照常提供」这条口径。板块名与证券代码都是中性占位。

const state = vi.hoisted(() => ({ failBlocks: false }))

vi.mock('../src/tdx/blocks.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/tdx/blocks.js')>()
  return {
    ...actual,
    loadBlockSnapshot: vi.fn(async () => {
      if (state.failBlocks) throw new Error('测试夹具：板块成员表不可读')
      return {
        blocks: [
          { name: '测试概念甲', rawName: '概念甲', category: 'concept' as const, source: 'infoharbor_block.dat' },
          { name: '测试风格甲', rawName: '风格甲', category: 'style' as const, source: 'infoharbor_block.dat' },
          { name: '测试概念乙', rawName: '概念乙', category: 'concept' as const, source: 'infoharbor_block.dat' },
        ],
        // 定义顺序：概念甲 → 风格甲 → 概念乙（概念按此顺序取第一个）。
        membership: new Map<string, readonly string[]>([['sz000001', ['测试概念甲', '测试风格甲', '测试概念乙']]]),
        industryNames: new Map<string, string>(),
        regionNames: new Map<string, string>([['000001', '测试地域']]),
        warnings: ['测试夹具：合成板块快照'],
      }
    }),
  }
})

vi.mock('../src/tdx/industry.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/tdx/industry.js')>()
  return {
    ...actual,
    loadIndustryCatalog: vi.fn(async () => ({ ok: false as const, reason: '测试夹具：行业目录不可读' })),
  }
})

const { buildStockContext } = await import('../src/formulas/data.js')

function config(tdxRoot: string | null): AppConfig {
  return { tdxRoot, industryMapPath: null } as unknown as AppConfig
}

describe('V14-FORMULA-CTX-01 板块名注入', () => {
  it('地域/概念/风格名如实注入，行业目录不可读时照常提供', async () => {
    const result = await buildStockContext(config('D:\\fake-tdx-ok'), { code: '000001', name: '测试证券', market: 'sz' }, undefined, 'sz')
    expect(result.context.regionName).toBe('测试地域')
    expect(result.context.conceptName).toBe('测试概念甲')
    expect(result.context.styleName).toBe('测试风格甲')
    // 行业目录不可读：行业为空并给出原因，但不影响这三项。
    expect(result.context.industry).toBeNull()
    expect(result.reason).toContain('行业目录')
    // 多概念板块：取定义顺序第一个，并如实告警。
    const conceptWarning = result.warnings.find(item => item.includes('2 个概念板块'))
    expect(conceptWarning).toBeDefined()
    expect(conceptWarning).toContain('测试概念甲')
    // 快照自身的降级说明也要透出。
    expect(result.warnings).toContain('测试夹具：合成板块快照')
  })

  it('概念/风格按「实际读到日线的市场」建索引，地域不依赖市场', async () => {
    const withVenue = await buildStockContext(config('D:\\fake-tdx-ok'), { code: '000001', name: '测试证券' }, undefined, 'sz')
    expect(withVenue.context.conceptName).toBe('测试概念甲')
    expect(withVenue.context.styleName).toBe('测试风格甲')

    // 身份里没有市场、也没传 blockMarket：概念/风格如实报缺并告警，地域照常。
    const noVenue = await buildStockContext(config('D:\\fake-tdx-ok'), { code: '000001', name: '测试证券' })
    expect(noVenue.context.conceptName).toBeUndefined()
    expect(noVenue.context.styleName).toBeUndefined()
    expect(noVenue.context.regionName).toBe('测试地域')
    expect(noVenue.warnings.some(item => item.includes('未确认该证券的市场归属'))).toBe(true)

    // 市场对不上时不得把别的市场的板块名安到这只证券上。
    const wrongVenue = await buildStockContext(config('D:\\fake-tdx-ok'), { code: '000001', name: '测试证券', market: 'sh' }, undefined, 'sh')
    expect(wrongVenue.context.conceptName).toBeUndefined()
    expect(wrongVenue.context.styleName).toBeUndefined()
    expect(wrongVenue.context.regionName).toBe('测试地域')
  })

  it('板块成员表读取失败时如实报缺并告警，不抛错、不编造板块名', async () => {
    state.failBlocks = true
    try {
      const result = await buildStockContext(config('D:\\fake-tdx-broken'), { code: '000001', name: '测试证券', market: 'sz' }, undefined, 'sz')
      expect(result.context.regionName).toBeUndefined()
      expect(result.context.conceptName).toBeUndefined()
      expect(result.context.styleName).toBeUndefined()
      expect(result.warnings.some(item => item.includes('本机板块成员表读取失败'))).toBe(true)
    } finally {
      state.failBlocks = false
    }
  })

  it('未配置通达信目录时三项都不可用，并给出原因', async () => {
    const result = await buildStockContext(config(null), { code: '000001', name: '测试证券', market: 'sz' }, undefined, 'sz')
    expect(result.context.regionName).toBeUndefined()
    expect(result.context.conceptName).toBeUndefined()
    expect(result.context.styleName).toBeUndefined()
    expect(result.reason).toContain('未配置 TDX 目录')
  })
})
