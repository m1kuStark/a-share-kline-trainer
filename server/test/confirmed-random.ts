import type { DatabaseSync } from 'node:sqlite'
import type { AppConfig } from '../src/config.js'
import { RandomTrainingService, type CreateRandomTrainingInput } from '../src/train/random-mode.js'

/** 旧引擎用例需要已开局的训练。和浏览器一样，服务器选股必须先确认。 */
export async function createConfirmedRandomTraining(database: DatabaseSync, config: AppConfig, input: CreateRandomTrainingInput) {
  const service = new RandomTrainingService(database, config)
  const result = await service.create(input)
  if ('training' in result) return result.training
  return service.confirm(result.pending.draftId).training
}
