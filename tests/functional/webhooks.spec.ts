import { createHmac } from 'node:crypto'
import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import {
  GatewayComSimulacao,
  GatewaySimulado,
} from '#modulos/pagamentos/frameworks-drivers/mercado-pago/gateway-simulado'
import type { SituacaoDoPagamento } from '#modulos/pagamentos/use-cases/ports/gateway-de-pagamentos'
import {
  comoAdmin,
  gerarOrcamento,
  prepararBanco,
  publicada,
  TOTAL_CENTAVOS,
  tiposPublicados,
} from '#tests/helpers/billing'

const SEGREDO_WEBHOOK = 'segredo-de-webhook-de-teste'
const SEGREDO_SIMULACAO = 'segredo-de-simulacao-de-teste'

/** Cabeçalhos como o Mercado Pago os envia. */
function assinatura(idDoRecurso: string, idDaRequisicao = 'req-1', segredo = SEGREDO_WEBHOOK) {
  const ts = String(Math.floor(Date.now() / 1000))
  const v1 = createHmac('sha256', segredo)
    .update(`id:${idDoRecurso};request-id:${idDaRequisicao};ts:${ts};`)
    .digest('hex')
  return { 'x-signature': `ts=${ts},v1=${v1}`, 'x-request-id': idDaRequisicao }
}

async function aprovado(client: any) {
  const gerado = await gerarOrcamento()
  const resposta = await comoAdmin()(client.post(`/billing/budgets/${gerado.orcamentoId}/approval`))
  return { ...gerado, pagamentoId: resposta.body().cobranca.pagamentoId as string }
}

/** Mercado Pago falso: a consulta devolve a situação programada. */
function usarMercadoPago(pagamentoId: string, situacao: SituacaoDoPagamento) {
  app.container.swap(GatewayComSimulacao, async () => {
    const simulado = await app.container.make(GatewaySimulado)
    const real = {
      criarCobranca: simulado.criarCobranca.bind(simulado),
      estornar: simulado.estornar.bind(simulado),
      consultarPagamento: async (idExterno: string) => ({
        idExterno,
        pagamentoId,
        situacao,
        valorCentavos: TOTAL_CENTAVOS,
      }),
    }
    return new GatewayComSimulacao(real, simulado)
  })
}

test.group('Webhook do Mercado Pago', (group) => {
  prepararBanco(group)
  group.each.teardown(() => app.container.restore(GatewayComSimulacao))

  test('notificação assinada confirma o pagamento', async ({ client, assert }) => {
    const { pagamentoId } = await aprovado(client)
    usarMercadoPago(pagamentoId, 'APROVADO')

    const resposta = await client
      .post('/billing/webhooks/mercado-pago')
      .qs({ 'data.id': '1234567890', 'type': 'payment' })
      .headers(assinatura('1234567890'))
      .json({ action: 'payment.updated', type: 'payment', data: { id: '1234567890' } })
    resposta.assertStatus(200)
    assert.deepEqual(resposta.body(), { recebida: true, efeito: 'confirmado' })
    assert.deepEqual((await publicada('PagamentoConfirmado')).dados, {
      pagamentoId,
      valorCentavos: TOTAL_CENTAVOS,
      idExterno: '1234567890',
    })

    // O Mercado Pago reenvia: sem novo efeito.
    const repetida = await client
      .post('/billing/webhooks/mercado-pago')
      .qs({ 'data.id': '1234567890', 'type': 'payment' })
      .headers(assinatura('1234567890', 'req-2'))
      .json({ type: 'payment', data: { id: '1234567890' } })
    assert.equal(repetida.body().efeito, 'repetido')
  })

  test('sem data.id na query, usa o id do corpo', async ({ client, assert }) => {
    const { pagamentoId } = await aprovado(client)
    usarMercadoPago(pagamentoId, 'PENDENTE')
    const resposta = await client
      .post('/billing/webhooks/mercado-pago')
      .headers(assinatura('555'))
      .json({ type: 'payment', data: { id: 555 } })
    resposta.assertStatus(200)
    assert.equal(resposta.body().efeito, 'sem-efeito')
  })

  test('assinatura inválida ou ausente: 401 e nada acontece', async ({ client, assert }) => {
    const semAssinatura = await client
      .post('/billing/webhooks/mercado-pago')
      .qs({ 'data.id': '1', 'type': 'payment' })
      .json({})
    semAssinatura.assertStatus(401)

    const outroSegredo = await client
      .post('/billing/webhooks/mercado-pago')
      .qs({ 'data.id': '1', 'type': 'payment' })
      .headers(assinatura('1', 'req-1', 'segredo-errado'))
      .json({})
    outroSegredo.assertStatus(401)
    assert.equal(outroSegredo.body().erro.codigo, 'NAO_AUTENTICADO')

    // Assinatura de outro recurso não vale para este.
    const trocado = await client
      .post('/billing/webhooks/mercado-pago')
      .qs({ 'data.id': '2', 'type': 'payment' })
      .headers(assinatura('1'))
      .json({})
    trocado.assertStatus(401)
    assert.deepEqual(await tiposPublicados(), [])
  })

  test('tópico que não é pagamento é aceito e ignorado', async ({ client, assert }) => {
    const resposta = await client
      .post('/billing/webhooks/mercado-pago')
      .qs({ 'data.id': '99', 'type': 'merchant_order' })
      .headers(assinatura('99'))
      .json({ type: 'merchant_order', data: { id: '99' } })
    resposta.assertStatus(200)
    assert.deepEqual(resposta.body(), { recebida: true, efeito: 'ignorada' })
  })
})

test.group('Simulação de webhook (homologação)', (group) => {
  prepararBanco(group)

  test('com o segredo, aplica a situação ao pagamento', async ({ client, assert }) => {
    const { pagamentoId } = await aprovado(client)
    const resposta = await client
      .post('/billing/webhooks/mercado-pago/simulation')
      .header('x-simulacao-segredo', SEGREDO_SIMULACAO)
      .json({ pagamentoId, situacao: 'APROVADO' })
    resposta.assertStatus(200)
    assert.equal(resposta.body().efeito, 'confirmado')
    assert.match(resposta.body().idExterno, /^SIMULADO-/)

    const recusada = await client
      .post('/billing/webhooks/mercado-pago/simulation')
      .header('x-simulacao-segredo', SEGREDO_SIMULACAO)
      .json({ pagamentoId, situacao: 'RECUSADO', valorCentavos: 1 })
    assert.equal(recusada.body().efeito, 'sem-efeito')
  })

  test('sem o segredo certo, a rota não existe', async ({ client }) => {
    const { pagamentoId } = await aprovado(client)
    ;(
      await client
        .post('/billing/webhooks/mercado-pago/simulation')
        .json({ pagamentoId, situacao: 'APROVADO' })
    ).assertStatus(404)
    ;(
      await client
        .post('/billing/webhooks/mercado-pago/simulation')
        .header('x-simulacao-segredo', 'errado')
        .json({ pagamentoId, situacao: 'APROVADO' })
    ).assertStatus(404)
  })

  test('corpo inválido e pagamento inexistente', async ({ client }) => {
    const simular = (corpo: object) =>
      client
        .post('/billing/webhooks/mercado-pago/simulation')
        .header('x-simulacao-segredo', SEGREDO_SIMULACAO)
        .json(corpo)
    ;(await simular({ pagamentoId: 'x', situacao: 'APROVADO' })).assertStatus(422)
    ;(
      await simular({ pagamentoId: '6f1c2b8e-0000-4000-8000-000000000000', situacao: 'APROVADO' })
    ).assertStatus(404)
  })
})
