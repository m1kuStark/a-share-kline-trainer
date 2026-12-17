import { readFile } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'

async function read(relative: string): Promise<string> {
  return readFile(new URL('../../' + relative, import.meta.url), 'utf8')
}

describe('V14-UI-FEEDBACK-01 infrastructure contract', () => {
  it('mounts the overlay host from main.ts', async () => {
    const main = await read('web/src/main.ts')
    expect(main).toMatch(/import \{ mountOverlayHost \} from '\.\/overlayHost'/)
    expect(main).toMatch(/mountOverlayHost\(\)/)
  })

  it('keeps the toast host polite and non-blocking', async () => {
    const host = await read('web/src/components/ToastHost.vue')
    expect(host).toMatch(/aria-live="polite"/)
    expect(host).toMatch(/role="status"/)
    expect(host).toMatch(/pointer-events: none/)
  })

  it('keeps the confirm dialog modal, escapeable and focus-trapped', async () => {
    const host = await read('web/src/components/ConfirmDialogHost.vue')
    expect(host).toMatch(/role="alertdialog"/)
    expect(host).toMatch(/aria-modal="true"/)
    expect(host).toMatch(/Escape/)
    expect(host).toMatch(/Tab/)
    expect(host).toMatch(/setAttribute\('inert'/)
  })

  it('does not offer an error kind for auto-dismissing toasts', async () => {
    const source = await read('web/src/toast.ts')
    expect(source).toMatch(/TOAST_KINDS = \['success', 'info', 'warning'\]/)
  })
})
