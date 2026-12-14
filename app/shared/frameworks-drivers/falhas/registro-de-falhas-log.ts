import logger from '@adonisjs/core/services/logger'
import type { RegistroDeFalhas } from '#shared/use-cases/registro-de-falhas'

export const registroDeFalhasLog: RegistroDeFalhas = {
  registrar(descricao, erro, contexto = {}) {
    logger.warn({ err: erro, ...contexto }, descricao)
  },
}
