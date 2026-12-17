// 只生成发布摘要到标准输出，不接触远端、更新源或本机用户数据。
import { readFileSync } from 'node:fs'
import { parseVersion, validateEntry } from '../../web/src/whatsNew.ts'

const args = process.argv.slice(2)
if (args.length > 1 || (args.length && args[0] !== '--mirror')) {
  throw new Error('用法：node scripts/release/notes.mjs [--mirror]')
}
const json = path => JSON.parse(readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8'))
const { version } = json('package.json')
if (!parseVersion(version)) throw new Error('源码版本号非法')
const entry = json(`web/src/whats-new/${version}.json`)
const errors = validateEntry(entry)
if (entry.version !== version || errors.length || !entry.items.length) {
  throw new Error(`v${version} 更新说明缺失或不合法：${errors.join('；')}`)
}
const lines = entry.items.map(item => item.text)
// 镜像的多行文本会被 YAML 折平，展示侧以分号分条。
if (lines.some(text => /[;；]/.test(text))) throw new Error('单条摘要请勿使用分号，镜像会将其拆开')
console.log(args[0] === '--mirror' ? lines.join('；') : lines.map(text => `- ${text}`).join('\n'))
