import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const repositoryUrl = 'https://github.com/m1kuStark/a-share-kline-trainer'
const webSrc = fileURLToPath(new URL('../../web/src/', import.meta.url))
const settingsPath = join(webSrc, 'components', 'TrainingSettings.vue')
const settings = await readFile(settingsPath, 'utf8')
const actions = settings.match(/<div\b[^>]*\bclass="[^"]*\babout-entry-actions\b[^"]*"[^>]*>([\s\S]*?)<\/div>/)?.[1] ?? ''
const link = actions.match(/(<a\b[^>]*>)\s*GitHub 仓库\s*<\/a>/)?.[1] ?? ''

describe('About GitHub repository link', () => {
  it('places the exact repository anchor immediately after the tour entry', () => {
    expect(link.match(/\shref="([^"]*)"/)?.[1]).toBe(repositoryUrl)
    expect(actions.slice(0, actions.indexOf(link))).toMatch(/使用说明\s*<\/button>\s*<button\b[^>]*>\s*新手引导\s*<\/button>\s*$/)
  })

  it('opens a new tab with both rel protections on the same anchor', () => {
    expect(link).toMatch(/\starget="_blank"/)
    const rel = link.match(/\srel="([^"]*)"/)?.[1].split(/\s+/)
    expect(rel).toEqual(expect.arrayContaining(['noopener', 'noreferrer']))
  })

  it('keeps the repository link enabled during training', () => {
    expect(link).not.toBe('')
    expect(link).not.toMatch(/\s(?::|v-bind:)?disabled(?=[\s=/>])/i)
  })

  it('keeps all about-entry buttons disabled during training', () => {
    for (const label of ['更新日志', '使用说明', '新手引导']) {
      const button = actions.match(new RegExp(`(<button\\b[^>]*>)\\s*${label}\\s*</button>`))?.[1]
      expect(button, label).toMatch(/\s:disabled="trainingInProgress"/)
    }
  })

  it('allows only the repository URL and the settings input placeholder in web sources', async () => {
    const targets = new Set<string>()
    for (const file of await readdir(webSrc, { recursive: true, withFileTypes: true })) {
      if (!file.isFile() || !/\.(?:vue|ts|json|css)$/i.test(file.name)) continue
      const path = join(file.parentPath, file.name)
      const source = await readFile(path, 'utf8')
      // Match the known illustrative placeholder as a whole, including its space.
      for (const [target] of source.matchAll(/https:\/\/…\/（latest\.yml 所在目录）|https?:\/\/[^\s"'`<>]+/gi)) targets.add(target)
    }
    expect(targets).toEqual(new Set([repositoryUrl, 'https://…/（latest.yml 所在目录）']))
  })

  it('wires desktop external window requests to the system browser and denies the app window', async () => {
    const main = await readFile(new URL('../../desktop/src/main.ts', import.meta.url), 'utf8')
    const createWindow = main.match(/^function createWindow\b[\s\S]*?^}/m)?.[0] ?? ''
    expect(createWindow).toContain('applyExternalLinkPolicy(win, new URL(url).origin)')
    const policy = main.match(/^function applyExternalLinkPolicy\b[\s\S]*?^}/m)?.[0] ?? ''
    const handler = policy.match(/win\.webContents\.setWindowOpenHandler\([\s\S]*?^\s*\}\)/m)?.[0] ?? ''
    expect(handler).toMatch(/if\s*\(classifyUrl\(url,\s*appOrigin\)\s*===\s*'external'\)\s*\{\s*(?:void\s+)?shell\.openExternal\(url\)/)
    expect(handler).toMatch(/\}\s*return\s*\{\s*action:\s*'deny'\s*\};?\s*\}\)$/)
  })
})
