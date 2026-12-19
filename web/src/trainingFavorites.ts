import type { Tier } from './api'

export interface Folder { id: string; name: string }
export interface Favorite extends Folder {
  folderId: string | null
  market: string
  code: string
  period: { tier: Tier; start: string } | { tier: 'RANGE'; start: string; end: string }
  clock: 'close_only' | 'open_close'
  adjust: 'forward' | 'raw'
  cash: number
  ordersEnabled: boolean
}
export type FavoriteConfig = Omit<Favorite, 'id' | 'folderId' | 'name'>
export interface FavoriteBook {
  version: 1
  revision: number
  folders: Folder[]
  items: Favorite[]
}
