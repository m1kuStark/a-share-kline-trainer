export type GuideChapter = 'training' | 'formula'
export type StudioStage = 'new' | 'edit' | 'writing' | 'validate' | 'security' | 'preview' | 'previewing' | 'finish'
interface Progress {
  chapter: GuideChapter; stepIndex: number; connected: boolean; dimension?: boolean; ready?: boolean; problem?: string
  dates?: { caption: string; valid: boolean } | null
  studioStep?: StudioStage; invalid?: boolean; previewFailed?: boolean
}
function page(key: string, index: number, title: string, caption: string, selector = `[data-guide="${key}"]`) {
  return { key, index, title, caption, selector }
}
/** Navigation describes the control to operate. The underlying pages own all actions and progress. */
export function guidePage(p: Progress, editing: boolean, checkRequested: boolean) {
  if (p.chapter === 'training') {
    if (!p.connected) return page('connect', 1, '先连接通达信', '选择包含 vipdoc 与 T0002 的本机目录。只读取本机行情，不会修改原文件。', '[data-tour="tdx-connect"]')
    if (p.stepIndex === 1) return page('mode', 1, '行情已连接', '点「经典模式」自己选股，或选「随机模式」练习盲盘。也可以点下一步，沿用当前模式。')
    if (p.dimension) return page('dimension', 2, '选择随机方式', '点「全随机」让训练器选股和时段，也可以只随机其中一项。需要修改时长或起始日时，点「直接填表」。')
    if (!p.ready) return page('stock', 2, '选一只股票', '在高亮框里输入代码或名称，再点一条候选确认。选好后再确认可用的训练日期。', '[data-guide="stock"], [data-guide="stock"] .suggestions')
    if (p.dates) return page('dates', 2, '选择训练日期', p.dates.caption)
    return page('start', 2, '确认设置，开始训练', p.problem || '点击高亮的「开始训练」进入练习。要改周期、日期或资金，先点「直接填表」。训练中暂时不能打开公式 IDE。', '[data-tour="launcher-start"]')
  }
  if (editing) return page('edit', 3, '修改源码', '改好后点「去校验」，再点击工作台上的「校验」。')
  switch (p.studioStep === 'writing' && checkRequested ? 'validate' : p.studioStep) {
    case 'new': return page('new', 2, '新建主图', '点「+ 主图」新建草稿。我们用一条五日均线练习，不会改动已有公式。')
    case 'writing':
    case 'edit': return page('edit', 3, '输入一条公式', '点击高亮的源码区，输入下面这行。也可以使用自己的公式。')
    case 'validate': return page('validate', 4, '校验这条公式', p.invalid ? '校验没通过。点「继续编辑」对照问题列表修改，再校验。' : '写完后点工作台右上角的「校验」。校验只检查公式，不会保存。')
    case 'security': return page('security', 5, '选择预览证券', '输入股票代码或名称，点选候选。也可输入完整六位代码后直接打开预览。', '.preview-security-block')
    case 'preview': return p.previewFailed
      ? page('security', 5, '预览未成功', '可以更换证券、重试预览或继续编辑。', '.preview-security-block')
      : page('preview', 6, '打开独立预览', '点击「打开预览」，查看均线是否出现在主图上。看完关闭预览窗口，回到工作台。')
    case 'finish': return page('finish', 7, '把公式留在本机', '给草稿起个名字。结束引导后，确认满意再点「保存」。下次训练可从主图指标菜单选择它。')
    default: return page('entry', 1, '打开公式工作台', '点击左侧高亮的「公式」，试着编写、校验并预览一条主图指标。')
  }
}
