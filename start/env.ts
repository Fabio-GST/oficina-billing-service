/*
|--------------------------------------------------------------------------
| Environment variables service
|--------------------------------------------------------------------------
|
| The `Env.create` method creates an instance of the Env service. The
| service validates the environment variables and also cast values
| to JavaScript data types.
|
*/

import { Env } from '@adonisjs/core/env'

export default await Env.create(new URL('../', import.meta.url), {
  NODE_ENV: Env.schema.enum(['development', 'production', 'test'] as const),
  PORT: Env.schema.number(),
  APP_KEY: Env.schema.string(),
  HOST: Env.schema.string({ format: 'host' }),
  LOG_LEVEL: Env.schema.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']),

  /*
  |----------------------------------------------------------
  | PostgreSQL (RDS do Billing). Testes usam "sqlite" em memória.
  |----------------------------------------------------------
  */
  DB_CONNECTION: Env.schema.enum.optional(['pg', 'sqlite'] as const),
  DB_HOST: Env.schema.string.optional({ format: 'host' }),
  DB_PORT: Env.schema.number.optional(),
  DB_USER: Env.schema.string.optional(),
  DB_PASSWORD: Env.schema.string.optional(),
  DB_DATABASE: Env.schema.string.optional(),
  DB_SSL_CA: Env.schema.string.optional(),

  /*
  |----------------------------------------------------------
  | Orçamento e cobrança
  |----------------------------------------------------------
  */
  PRAZO_APROVACAO_HORAS: Env.schema.number.optional(),
  PRAZO_PAGAMENTO_HORAS: Env.schema.number.optional(),
  TENTATIVAS_DE_PAGAMENTO: Env.schema.number.optional(),

  /*
  |----------------------------------------------------------
  | Mercado Pago. Sem access token, a cobrança é simulada
  | (desenvolvimento e testes). URL_PUBLICA é o endereço
  | público do serviço (webhook e retorno do checkout).
  |----------------------------------------------------------
  */
  URL_PUBLICA: Env.schema.string.optional({ format: 'url', tld: false }),
  MERCADO_PAGO_ACCESS_TOKEN: Env.schema.string.optional(),
  MERCADO_PAGO_WEBHOOK_SEGREDO: Env.schema.string.optional(),
  /** Só em homologação: habilita a simulação de webhook protegida por este segredo. */
  SIMULACAO_DE_PAGAMENTO_SEGREDO: Env.schema.string.optional(),

  /*
  |----------------------------------------------------------
  | Mensageria: "aws" (SNS + SQS) ou "memoria" (sem broker).
  |----------------------------------------------------------
  */
  MENSAGERIA_DRIVER: Env.schema.enum.optional(['aws', 'memoria'] as const),
  SNS_TOPICO_ARN: Env.schema.string.optional(),
  SQS_FILA_URL: Env.schema.string.optional(),
  SQS_DLQ_URL: Env.schema.string.optional(),
  AWS_REGION: Env.schema.string.optional(),

  /*
  |----------------------------------------------------------
  | JWT: mesmo segredo do OS Service e da Function de CPF.
  |----------------------------------------------------------
  */
  JWT_SECRET: Env.schema.string(),
  JWT_EXPIRES_IN: Env.schema.string.optional(),

  /*
  |----------------------------------------------------------
  | Observabilidade (New Relic). Sem a license key o agente e a
  | telemetria de negócio ficam desligados (local e testes).
  |----------------------------------------------------------
  */
  NEW_RELIC_LICENSE_KEY: Env.schema.string.optional(),
  NEW_RELIC_APP_NAME: Env.schema.string.optional(),
})
