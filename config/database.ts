import { readFileSync } from 'node:fs'
import env from '#start/env'
import { defineConfig } from '@adonisjs/lucid'

/**
 * PostgreSQL (RDS próprio do Billing Service) em desenvolvimento e na nuvem.
 * Nos testes, SQLite em memória (`DB_CONNECTION=sqlite` no `.env.test`): rápido
 * e sem infraestrutura. O SQL usado pelos repositórios é o comum aos dois.
 *
 * O RDS PostgreSQL exige TLS. Com `DB_SSL_CA` apontando para o pacote de
 * certificados da AWS (incluído na imagem), o certificado do servidor é
 * verificado.
 */
function tls() {
  const ca = env.get('DB_SSL_CA')
  if (!ca) return undefined
  return { ca: readFileSync(ca, 'utf8'), rejectUnauthorized: true }
}

const dbConfig = defineConfig({
  connection: env.get('DB_CONNECTION', 'pg'),
  connections: {
    pg: {
      client: 'pg',
      connection: {
        host: env.get('DB_HOST'),
        port: env.get('DB_PORT', 5432),
        user: env.get('DB_USER'),
        password: env.get('DB_PASSWORD'),
        database: env.get('DB_DATABASE'),
        ssl: tls(),
      },
      pool: { min: 0, max: 10 },
      migrations: {
        naturalSort: true,
        paths: ['database/migrations'],
      },
    },

    sqlite: {
      client: 'better-sqlite3',
      connection: { filename: ':memory:' },
      useNullAsDefault: true,
      // Uma conexão persistente para o banco :memory: sobreviver entre as queries.
      pool: { min: 1, max: 1 },
      migrations: {
        naturalSort: true,
        paths: ['database/migrations'],
      },
    },
  },
})

export default dbConfig
