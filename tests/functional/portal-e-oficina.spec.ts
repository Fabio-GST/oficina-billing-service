import { randomUUID } from 'node:crypto'
import { test } from '@japa/runner'
import {
  comoAdmin,
  comoCliente,
  gerarOrcamento,
  prepararBanco,
  relogio,
  TOTAL_CENTAVOS,
  tiposPublicados,
} from '#tests/helpers/billing'

test.group('Portal do cliente', (group) => {
  prepararBanco(group)

  test('o cliente lista e consulta só os próprios orçamentos', async ({ client, assert }) => {
    const meu = await gerarOrcamento()
    const deOutro = await gerarOrcamento()
    const autenticar = comoCliente(meu.clienteId)

    const lista = await autenticar(client.get('/billing/me/budgets'))
    lista.assertStatus(200)
    assert.deepEqual(
      lista.body().map((o: { id: string }) => o.id),
      [meu.orcamentoId]
    )

    const detalhe = await autenticar(client.get(`/billing/me/budgets/${meu.orcamentoId}`))
    detalhe.assertStatus(200)
    assert.deepInclude(detalhe.body(), {
      status: 'AGUARDANDO_APROVACAO',
      totalCentavos: TOTAL_CENTAVOS,
      cobranca: null,
    })
    assert.lengthOf(detalhe.body().itens, 2)

    const alheio = await autenticar(client.get(`/billing/me/budgets/${deOutro.orcamentoId}`))
    alheio.assertStatus(404)
    const aprovarAlheio = await autenticar(
      client.post(`/billing/me/budgets/${deOutro.orcamentoId}/approval`)
    )
    aprovarAlheio.assertStatus(404)
  })

  test('ao aprovar, o cliente recebe o link de pagamento', async ({ client, assert }) => {
    const { orcamentoId, clienteId } = await gerarOrcamento()
    const resposta = await comoCliente(clienteId)(
      client.post(`/billing/me/budgets/${orcamentoId}/approval`)
    )
    resposta.assertStatus(200)
    assert.equal(resposta.body().status, 'APROVADO')
    assert.deepInclude(resposta.body().cobranca, {
      status: 'AGUARDANDO_PAGAMENTO',
      valorCentavos: TOTAL_CENTAVOS,
      expiraEm: '2026-12-15T12:00:00.000Z',
    })
    const link = resposta.body().cobranca.linkDePagamento as string
    assert.match(link, /^http:\/\/billing\.test\/billing\/payments\/[0-9a-f-]{36}\/checkout$/)

    // O checkout simulado mostra o valor e como confirmar.
    const checkout = await client.get(new URL(link).pathname)
    checkout.assertStatus(200)
    assert.equal(checkout.body().valorCentavos, TOTAL_CENTAVOS)
  })

  test('o cliente recusa com motivo; depois disso não pode aprovar', async ({ client, assert }) => {
    const { orcamentoId, clienteId } = await gerarOrcamento()
    const autenticar = comoCliente(clienteId)
    const recusa = await autenticar(
      client.post(`/billing/me/budgets/${orcamentoId}/refusal`).json({ motivo: 'Achei caro' })
    )
    recusa.assertStatus(200)
    assert.deepInclude(recusa.body(), { status: 'RECUSADO', motivo: 'Achei caro' })

    const aprovacao = await autenticar(client.post(`/billing/me/budgets/${orcamentoId}/approval`))
    aprovacao.assertStatus(422)
    assert.equal(aprovacao.body().erro.codigo, 'REGRA_DE_NEGOCIO_VIOLADA')
    assert.deepEqual(await tiposPublicados(), ['OrcamentoGerado', 'OrcamentoRecusado'])
  })

  test('aprovação fora do prazo é recusada', async ({ client, assert }) => {
    const { orcamentoId, clienteId } = await gerarOrcamento()
    relogio.avancarHoras(169)
    const resposta = await comoCliente(clienteId)(
      client.post(`/billing/me/budgets/${orcamentoId}/approval`)
    )
    resposta.assertStatus(422)
    assert.include(resposta.body().erro.mensagem, 'prazo')
  })

  test('motivo longo demais é inválido', async ({ client }) => {
    const { orcamentoId, clienteId } = await gerarOrcamento()
    const resposta = await comoCliente(clienteId)(
      client.post(`/billing/me/budgets/${orcamentoId}/refusal`).json({ motivo: 'x'.repeat(501) })
    )
    resposta.assertStatus(422)
  })
})

test.group('Rotas da oficina', (group) => {
  prepararBanco(group)

  test('lista com filtros, detalha e aprova no balcão', async ({ client, assert }) => {
    const autenticar = comoAdmin()
    const primeiro = await gerarOrcamento()
    await gerarOrcamento()

    const todos = await autenticar(client.get('/billing/budgets'))
    todos.assertStatus(200)
    assert.lengthOf(todos.body(), 2)

    const daOs = await autenticar(
      client.get('/billing/budgets').qs({ ordemServicoId: primeiro.ordemServicoId })
    )
    assert.deepEqual(
      daOs.body().map((o: { id: string }) => o.id),
      [primeiro.orcamentoId]
    )

    const aprovado = await autenticar(
      client.post(`/billing/budgets/${primeiro.orcamentoId}/approval`)
    )
    aprovado.assertStatus(200)
    const pagamentoId = aprovado.body().cobranca.pagamentoId as string

    const porStatus = await autenticar(client.get('/billing/budgets').qs({ status: 'APROVADO' }))
    assert.lengthOf(porStatus.body(), 1)

    const detalhe = await autenticar(client.get(`/billing/budgets/${primeiro.orcamentoId}`))
    assert.equal(detalhe.body().cobranca.pagamentoId, pagamentoId)

    const pagamento = await autenticar(client.get(`/billing/payments/${pagamentoId}`))
    pagamento.assertStatus(200)
    assert.deepInclude(pagamento.body(), {
      orcamentoId: primeiro.orcamentoId,
      status: 'AGUARDANDO_PAGAMENTO',
      valorCentavos: TOTAL_CENTAVOS,
      tentativasRecusadas: 0,
    })
  })

  test('recusa no balcão e filtros inválidos', async ({ client, assert }) => {
    const autenticar = comoAdmin()
    const { orcamentoId } = await gerarOrcamento()
    const recusa = await autenticar(client.post(`/billing/budgets/${orcamentoId}/refusal`).json({}))
    recusa.assertStatus(200)
    assert.isNull(recusa.body().motivo)

    const invalido = await autenticar(client.get('/billing/budgets').qs({ status: 'PAGO' }))
    invalido.assertStatus(422)
    const inexistente = await autenticar(client.get(`/billing/payments/${randomUUID()}`))
    inexistente.assertStatus(404)
  })

  test('sem token: 401; token de cliente na oficina e de admin no portal: 403', async ({
    client,
  }) => {
    ;(await client.get('/billing/budgets')).assertStatus(401)
    ;(await comoCliente(randomUUID())(client.get('/billing/budgets'))).assertStatus(403)
    ;(await comoAdmin()(client.get('/billing/me/budgets'))).assertStatus(403)
  })
})
