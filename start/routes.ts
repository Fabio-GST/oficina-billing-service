/*
|--------------------------------------------------------------------------
| Routes file
|--------------------------------------------------------------------------
|
| Rotas REST do Billing Service. Todas ficam sob o prefixo `/billing`, que é
| como o Ingress do ambiente encaminha o tráfego para este serviço (sem
| reescrita de caminho). As URLs seguem a convenção em inglês; o código de
| domínio por trás é escrito na Linguagem Ubíqua em português.
|
*/

import router from '@adonisjs/core/services/router'
import AutoSwagger from 'adonis-autoswagger'
import { middleware } from '#start/kernel'
import swagger from '#config/swagger'
import { obterEspecificacao } from '#start/documentacao'

const OrcamentosController = () =>
  import('#modulos/orcamentos/interface-adapters/controllers/orcamentos_controller')
const MeusOrcamentosController = () =>
  import('#modulos/orcamentos/interface-adapters/controllers/meus_orcamentos_controller')
const PagamentosController = () =>
  import('#modulos/pagamentos/interface-adapters/controllers/pagamentos_controller')
const WebhooksController = () =>
  import('#modulos/pagamentos/interface-adapters/controllers/webhooks_controller')

const HealthController = () => import('#controllers/health_controller')

export const PREFIXO = '/billing'

/*
| Healthcheck: `/health` é o liveness (processo responde); `/health/ready` é o
| readiness (consulta o PostgreSQL) usado pelo Kubernetes antes de rotear
| tráfego. Ficam na raiz porque são chamados direto no pod, não pelo Ingress.
*/
router.get('/health', [HealthController, 'liveness'])
router.get('/health/ready', [HealthController, 'readiness'])

/*
| Documentação OpenAPI / Swagger UI (ver `start/documentacao.ts`) e rotas
| públicas: notificações do Mercado Pago (assinadas) e checkout simulado.
*/
router
  .group(() => {
    router.get('/', async () => ({
      servico: 'Billing Service - Oficina Mecânica',
      documentacao: `${PREFIXO}/docs`,
    }))
    router.get('/swagger', () => obterEspecificacao())
    router.get('/docs', async () => AutoSwagger.default.ui(`${PREFIXO}/swagger`, swagger))

    router.post('/webhooks/mercado-pago', [WebhooksController, 'mercadoPago'])
    router.post('/webhooks/mercado-pago/simulation', [WebhooksController, 'simular'])
    router.get('/payments/:id/checkout', [PagamentosController, 'checkout'])
  })
  .prefix(PREFIXO)

/*
| Oficina: JWT válido (emitido pelo OS Service) E papel `admin`.
*/
router
  .group(() => {
    router.get('/budgets', [OrcamentosController, 'index'])
    router.get('/budgets/:id', [OrcamentosController, 'show'])
    router.post('/budgets/:id/approval', [OrcamentosController, 'aprovar'])
    router.post('/budgets/:id/refusal', [OrcamentosController, 'recusar'])
    router.get('/payments/:id', [PagamentosController, 'show'])
  })
  .prefix(PREFIXO)
  .use([middleware.auth(), middleware.papel({ papeis: ['admin'] })])

/*
| Portal do cliente: JWT da Function de autenticação por CPF E papel
| `cliente`. O cliente só enxerga e decide sobre os próprios orçamentos.
*/
router
  .group(() => {
    router.get('/me/budgets', [MeusOrcamentosController, 'index'])
    router.get('/me/budgets/:id', [MeusOrcamentosController, 'show'])
    router.post('/me/budgets/:id/approval', [MeusOrcamentosController, 'aprovar'])
    router.post('/me/budgets/:id/refusal', [MeusOrcamentosController, 'recusar'])
  })
  .prefix(PREFIXO)
  .use([middleware.auth(), middleware.papel({ papeis: ['cliente'] })])
