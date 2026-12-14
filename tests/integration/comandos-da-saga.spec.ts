import { randomUUID } from 'node:crypto'
import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import { FalhaNoGatewayDePagamentos } from '#modulos/pagamentos/use-cases/ports/gateway-de-pagamentos'
import { GatewaySimulado } from '#modulos/pagamentos/frameworks-drivers/mercado-pago/gateway-simulado'
import {
  AplicarSituacaoDoPagamento,
  ProcessarNotificacaoDePagamento,
} from '#modulos/pagamentos/use-cases/confirmacao'
import {
  ExpirarCobrancasVencidas,
  GerarCobranca,
  GerarCobrancasPendentes,
} from '#modulos/pagamentos/use-cases/cobranca'
import { ObterPagamento } from '#modulos/pagamentos/use-cases/consultas'
import { StatusPagamento } from '#modulos/pagamentos/entities/pagamento'
import {
  AprovarOrcamento,
  ExpirarOrcamentosVencidos,
} from '#modulos/orcamentos/use-cases/decisao-do-cliente'
import { ObterOrcamento } from '#modulos/orcamentos/use-cases/consultas'
import { StatusOrcamento } from '#modulos/orcamentos/entities/orcamento'
import {
  comando,
  gerarOrcamento,
  ITENS,
  mensagensPublicadas,
  prepararBanco,
  publicada,
  receber,
  relogio,
  TOTAL_CENTAVOS,
  tiposPublicados,
} from '#tests/helpers/billing'
import { errosDeContrato } from '#tests/helpers/contrato'
import { capturarErro } from '#tests/helpers/erros'

const fazer = <T>(token: abstract new (...args: any[]) => T): Promise<T> =>
  app.container.make(token as never)

async function assertContratos(assert: { deepEqual: Function }) {
  for (const m of await mensagensPublicadas()) assert.deepEqual(errosDeContrato(m), [], m.tipo)
}

/** Orçamento gerado e aprovado; devolve o pagamento com o link já criado. */
async function aprovado() {
  const gerado = await gerarOrcamento()
  const { cobranca } = await (
    await fazer(AprovarOrcamento)
  ).executar({
    orcamentoId: gerado.orcamentoId,
  })
  return { ...gerado, pagamentoId: cobranca!.pagamentoId }
}

/** Orçamento aprovado e pago (pagamento simulado). */
async function pago() {
  const dados = await aprovado()
  const efeito = await (
    await fazer(AplicarSituacaoDoPagamento)
  ).executar({
    pagamentoId: dados.pagamentoId,
    idExterno: 'SIMULADO-pagamento-1',
    situacao: 'APROVADO',
    valorCentavos: TOTAL_CENTAVOS,
  })
  return { ...dados, efeito }
}

test.group('GerarOrcamento', (group) => {
  prepararBanco(group)

  test('calcula o orçamento, responde OrcamentoGerado e repete a resposta sem duplicar', async ({
    assert,
  }) => {
    const ordemServicoId = randomUUID()
    const dados = {
      revisao: 1,
      cliente: { id: randomUUID(), nome: 'Maria Silva' },
      itens: ITENS,
    }
    const primeiro = comando('GerarOrcamento', ordemServicoId, dados)
    assert.equal(await receber(primeiro), 'processada')
    assert.equal(await receber(primeiro), 'duplicada')

    // Reenviado pelo orquestrador como outra mensagem (timeout): mesma resposta.
    await receber(comando('GerarOrcamento', ordemServicoId, dados, primeiro.sagaId))

    const gerados = (await mensagensPublicadas()).filter((m) => m.tipo === 'OrcamentoGerado')
    assert.lengthOf(gerados, 2)
    assert.equal(gerados[0].dados.orcamentoId, gerados[1].dados.orcamentoId)
    assert.deepInclude(gerados[0].dados, { revisao: 1, totalCentavos: TOTAL_CENTAVOS })
    assert.equal(gerados[0].dados.expiraEm, '2026-12-21T12:00:00.000Z')
    assert.equal(gerados[0].causadaPor, primeiro.id)
    assert.equal(gerados[0].sagaId, primeiro.sagaId)
    await assertContratos(assert)
  })

  test('nova revisão da mesma OS gera outro orçamento', async ({ assert }) => {
    const ordemServicoId = randomUUID()
    const cliente = { id: randomUUID(), nome: 'Maria' }
    await receber(comando('GerarOrcamento', ordemServicoId, { revisao: 1, cliente, itens: ITENS }))
    await receber(
      comando('GerarOrcamento', ordemServicoId, { revisao: 2, cliente, itens: [ITENS[0]] })
    )
    const gerados = (await mensagensPublicadas()).filter((m) => m.tipo === 'OrcamentoGerado')
    assert.notEqual(gerados[0].dados.orcamentoId, gerados[1].dados.orcamentoId)
    assert.equal(gerados[1].dados.totalCentavos, 18000)
  })

  test('comando inválido falha e fica na fila (não é marcado)', async ({ assert }) => {
    const invalido = comando('GerarOrcamento', randomUUID(), {
      revisao: 1,
      cliente: { id: randomUUID(), nome: 'Maria' },
      itens: [],
    })
    assert.match(String(await capturarErro(() => receber(invalido))), /ao menos um item/)
    assert.deepEqual(await tiposPublicados(), [])
  })
})

test.group('Aprovação e cobrança', (group) => {
  prepararBanco(group)

  test('aprovar publica OrcamentoAprovado e CobrancaGerada com o link', async ({ assert }) => {
    const { pagamentoId, orcamentoId, sagaId } = await aprovado()
    assert.deepEqual(await tiposPublicados(), [
      'OrcamentoGerado',
      'OrcamentoAprovado',
      'CobrancaGerada',
    ])

    const cobranca = await publicada('CobrancaGerada')
    assert.deepEqual(cobranca.dados, {
      orcamentoId,
      pagamentoId,
      valorCentavos: TOTAL_CENTAVOS,
      linkDePagamento: `http://billing.test/billing/payments/${pagamentoId}/checkout`,
      expiraEm: '2026-12-15T12:00:00.000Z',
    })
    assert.equal(cobranca.sagaId, sagaId)
    assert.notProperty(cobranca, 'causadaPor')
    await assertContratos(assert)

    // Aprovar de novo não abre outra cobrança nem republica.
    const segunda = await (await fazer(AprovarOrcamento)).executar({ orcamentoId })
    assert.equal(segunda.cobranca!.pagamentoId, pagamentoId)
    assert.lengthOf(await tiposPublicados(), 3)
  })

  test('provedor fora do ar na aprovação: a cobrança é criada pela retentativa', async ({
    assert,
  }) => {
    const gerado = await gerarOrcamento()
    const gateway = await fazer(GatewaySimulado)
    gateway.proximaFalha = new FalhaNoGatewayDePagamentos('Mercado Pago fora do ar', false)

    const { orcamento, cobranca } = await (
      await fazer(AprovarOrcamento)
    ).executar({
      orcamentoId: gerado.orcamentoId,
    })
    assert.equal(orcamento.status, StatusOrcamento.APROVADO)
    assert.equal(cobranca!.status, StatusPagamento.AGUARDANDO_COBRANCA)
    assert.isNull(cobranca!.linkDePagamento)
    assert.deepEqual(await tiposPublicados(), ['OrcamentoGerado', 'OrcamentoAprovado'])

    const retentativa = await fazer(GerarCobrancasPendentes)
    assert.deepEqual(
      await retentativa.executar(),
      { geradas: 0, falhas: [] },
      'respeita a carência'
    )
    relogio.avancarHoras(1)
    assert.deepEqual(await retentativa.executar(), { geradas: 1, falhas: [] })
    assert.include(await tiposPublicados(), 'CobrancaGerada')
    assert.isFalse(await (await fazer(GerarCobranca)).executar(cobranca!.pagamentoId))
  })

  test('retentativa que falha devolve a falha e tenta de novo depois', async ({ assert }) => {
    const gerado = await gerarOrcamento()
    const gateway = await fazer(GatewaySimulado)
    gateway.proximaFalha = new FalhaNoGatewayDePagamentos('fora do ar', false)
    await (await fazer(AprovarOrcamento)).executar({ orcamentoId: gerado.orcamentoId })
    relogio.avancarHoras(1)
    gateway.proximaFalha = new FalhaNoGatewayDePagamentos('ainda fora do ar', false)

    const { geradas, falhas } = await (await fazer(GerarCobrancasPendentes)).executar()
    assert.equal(geradas, 0)
    assert.lengthOf(falhas, 1)
    assert.equal((await (await fazer(GerarCobrancasPendentes)).executar()).geradas, 1)
  })

  test('orçamento sem valor é quitado sem passar pelo Mercado Pago', async ({ assert }) => {
    const gerado = await gerarOrcamento({ itens: [{ ...ITENS[0], precoUnitarioCentavos: 0 }] })
    const { cobranca } = await (
      await fazer(AprovarOrcamento)
    ).executar({
      orcamentoId: gerado.orcamentoId,
    })
    assert.equal(cobranca!.status, StatusPagamento.CONFIRMADO)
    assert.deepEqual(await tiposPublicados(), [
      'OrcamentoGerado',
      'OrcamentoAprovado',
      'PagamentoConfirmado',
    ])
    assert.deepInclude((await publicada('PagamentoConfirmado')).dados, {
      valorCentavos: 0,
      idExterno: 'ISENTO',
    })
    assert.lengthOf((await fazer(GatewaySimulado)).cobrancas, 0)
    await assertContratos(assert)
  })
})

test.group('Notificação de pagamento', (group) => {
  prepararBanco(group)

  test('aprovado confirma, emite nota fiscal e publica PagamentoConfirmado uma vez', async ({
    assert,
  }) => {
    const { pagamentoId, efeito } = await pago()
    assert.equal(efeito, 'confirmado')
    const confirmado = await publicada('PagamentoConfirmado')
    assert.deepEqual(confirmado.dados, {
      pagamentoId,
      valorCentavos: TOTAL_CENTAVOS,
      idExterno: 'SIMULADO-pagamento-1',
    })
    const pagamento = await (await fazer(ObterPagamento)).executar(pagamentoId)
    assert.match(pagamento.notaFiscalNumero!, /^NF-/)

    const repetida = await (
      await fazer(AplicarSituacaoDoPagamento)
    ).executar({
      pagamentoId,
      idExterno: 'SIMULADO-pagamento-1',
      situacao: 'APROVADO',
      valorCentavos: TOTAL_CENTAVOS,
    })
    assert.equal(repetida, 'repetido')
    assert.lengthOf(
      (await tiposPublicados()).filter((t) => t === 'PagamentoConfirmado'),
      1
    )
    await assertContratos(assert)
  })

  test('tentativas recusadas até o limite publicam PagamentoRecusado', async ({ assert }) => {
    const { pagamentoId } = await aprovado()
    const aplicar = await fazer(AplicarSituacaoDoPagamento)
    const recusa = (idExterno: string) =>
      aplicar.executar({ pagamentoId, idExterno, situacao: 'RECUSADO', valorCentavos: 1 })

    assert.equal(await recusa('r1'), 'tentativa-recusada')
    assert.equal(await recusa('r2'), 'tentativa-recusada')
    assert.equal(await recusa('r3'), 'recusado')
    assert.equal(await recusa('r4'), 'sem-efeito')
    assert.deepInclude((await publicada('PagamentoRecusado')).dados, {
      pagamentoId,
      motivo: 'RECUSADO',
    })
    await assertContratos(assert)
  })

  test('pendente e pagamento desconhecido não têm efeito', async ({ assert }) => {
    const { pagamentoId } = await aprovado()
    const aplicar = await fazer(AplicarSituacaoDoPagamento)
    assert.equal(
      await aplicar.executar({
        pagamentoId,
        idExterno: 'x',
        situacao: 'PENDENTE',
        valorCentavos: 1,
      }),
      'sem-efeito'
    )
    assert.equal(
      await aplicar.executar({
        pagamentoId: randomUUID(),
        idExterno: 'x',
        situacao: 'APROVADO',
        valorCentavos: 1,
      }),
      'pagamento-desconhecido'
    )
  })

  test('pagamento que chega depois da expiração é devolvido ao cliente', async ({ assert }) => {
    const { pagamentoId } = await aprovado()
    relogio.avancarHoras(25)
    assert.equal(await (await fazer(ExpirarCobrancasVencidas)).executar(), 1)

    const efeito = await (
      await fazer(AplicarSituacaoDoPagamento)
    ).executar({
      pagamentoId,
      idExterno: 'SIMULADO-tarde',
      situacao: 'APROVADO',
      valorCentavos: TOTAL_CENTAVOS,
    })
    assert.equal(efeito, 'estornado-por-chegar-tarde')
    assert.deepEqual((await fazer(GatewaySimulado)).estornos, ['SIMULADO-tarde'])
    const pagamento = await (await fazer(ObterPagamento)).executar(pagamentoId)
    assert.equal(pagamento.status, StatusPagamento.EXPIRADO)
    assert.equal(pagamento.estornosAutomaticos[0].idExterno, 'SIMULADO-tarde')
    assert.notInclude(await tiposPublicados(), 'PagamentoConfirmado')
  })

  test('a notificação consulta a situação no provedor', async ({ assert }) => {
    const { pagamentoId } = await aprovado()
    const gateway = {
      consultarPagamento: async (idExterno: string) => ({
        idExterno,
        pagamentoId,
        situacao: 'APROVADO' as const,
        valorCentavos: TOTAL_CENTAVOS,
      }),
    }
    const processar = new ProcessarNotificacaoDePagamento(
      gateway as never,
      await fazer(AplicarSituacaoDoPagamento)
    )
    assert.equal(await processar.executar('mp-123'), 'confirmado')

    const deOutraIntegracao = new ProcessarNotificacaoDePagamento(
      {
        consultarPagamento: async () => ({
          ...(await gateway.consultarPagamento('1')),
          pagamentoId: null,
        }),
      } as never,
      await fazer(AplicarSituacaoDoPagamento)
    )
    assert.equal(await deOutraIntegracao.executar('1'), 'pagamento-desconhecido')
  })
})

test.group('Compensações', (group) => {
  prepararBanco(group)

  test('EstornarPagamento estorna o pago e responde PagamentoEstornado; repetido não estorna de novo', async ({
    assert,
  }) => {
    const { pagamentoId, ordemServicoId, sagaId } = await pago()
    const estornar = (motivo = 'Peças indisponíveis') =>
      comando('EstornarPagamento', ordemServicoId, { pagamentoId, motivo }, sagaId)

    const primeiro = estornar()
    await receber(primeiro)
    await receber(estornar())
    const estornos = (await mensagensPublicadas()).filter((m) => m.tipo === 'PagamentoEstornado')
    assert.lengthOf(estornos, 2)
    assert.deepEqual(estornos[0].dados, { pagamentoId, valorCentavos: TOTAL_CENTAVOS })
    assert.equal(estornos[0].causadaPor, primeiro.id)
    assert.deepEqual((await fazer(GatewaySimulado)).estornos, ['SIMULADO-pagamento-1'])
    const pagamento = await (await fazer(ObterPagamento)).executar(pagamentoId)
    assert.equal(pagamento.status, StatusPagamento.ESTORNADO)
    await assertContratos(assert)
  })

  test('cobrança ainda não paga é cancelada e o estorno responde com valor zero', async ({
    assert,
  }) => {
    const { pagamentoId, ordemServicoId } = await aprovado()
    await receber(comando('EstornarPagamento', ordemServicoId, { pagamentoId, motivo: 'timeout' }))
    assert.deepEqual((await publicada('PagamentoEstornado')).dados, {
      pagamentoId,
      valorCentavos: 0,
    })
    const pagamento = await (await fazer(ObterPagamento)).executar(pagamentoId)
    assert.equal(pagamento.status, StatusPagamento.CANCELADO)

    // Pagamento desconhecido também responde, para o orquestrador não esperar.
    const desconhecido = randomUUID()
    await receber(
      comando('EstornarPagamento', ordemServicoId, { pagamentoId: desconhecido, motivo: 'x' })
    )
    assert.deepEqual((await publicada('PagamentoEstornado')).dados, {
      pagamentoId: desconhecido,
      valorCentavos: 0,
    })
  })

  test('estorno recusado pelo provedor responde EstornoFalhou e não tenta de novo', async ({
    assert,
  }) => {
    const { pagamentoId, ordemServicoId } = await pago()
    const gateway = await fazer(GatewaySimulado)
    gateway.proximaFalha = new FalhaNoGatewayDePagamentos('Payment too old to be refunded', true)

    await receber(comando('EstornarPagamento', ordemServicoId, { pagamentoId, motivo: 'x' }))
    await receber(comando('EstornarPagamento', ordemServicoId, { pagamentoId, motivo: 'x' }))
    const falhas = (await mensagensPublicadas()).filter((m) => m.tipo === 'EstornoFalhou')
    assert.lengthOf(falhas, 2)
    assert.deepEqual(falhas[1].dados, { pagamentoId, motivo: 'Payment too old to be refunded' })
    assert.lengthOf(gateway.estornos, 0)
    const pagamento = await (await fazer(ObterPagamento)).executar(pagamentoId)
    assert.equal(pagamento.status, StatusPagamento.ESTORNO_FALHOU)
    await assertContratos(assert)
  })

  test('falha transitória no estorno volta para a fila sem marcar a mensagem', async ({
    assert,
  }) => {
    const { pagamentoId, ordemServicoId } = await pago()
    const gateway = await fazer(GatewaySimulado)
    gateway.proximaFalha = new FalhaNoGatewayDePagamentos('timeout', false)
    const mensagem = comando('EstornarPagamento', ordemServicoId, { pagamentoId, motivo: 'x' })

    assert.match(String(await capturarErro(() => receber(mensagem))), /timeout/)
    assert.notInclude(await tiposPublicados(), 'PagamentoEstornado')
    assert.equal(await receber(mensagem), 'processada')
    assert.include(await tiposPublicados(), 'PagamentoEstornado')
  })

  test('orçamento isento confirmado é "estornado" sem provedor', async ({ assert }) => {
    const gerado = await gerarOrcamento({ itens: [{ ...ITENS[0], precoUnitarioCentavos: 0 }] })
    const { cobranca } = await (
      await fazer(AprovarOrcamento)
    ).executar({
      orcamentoId: gerado.orcamentoId,
    })
    await receber(
      comando('EstornarPagamento', gerado.ordemServicoId, {
        pagamentoId: cobranca!.pagamentoId,
        motivo: 'x',
      })
    )
    assert.deepEqual((await publicada('PagamentoEstornado')).dados, {
      pagamentoId: cobranca!.pagamentoId,
      valorCentavos: 0,
    })
    assert.lengthOf((await fazer(GatewaySimulado)).estornos, 0)
  })

  test('CancelarOrcamento invalida o orçamento e a cobrança pendente', async ({ assert }) => {
    const { orcamentoId, ordemServicoId, pagamentoId } = await aprovado()
    const mensagem = comando('CancelarOrcamento', ordemServicoId, {
      orcamentoId,
      motivo: 'Pagamento recusado',
    })
    await receber(mensagem)

    const { orcamento, cobranca } = await (await fazer(ObterOrcamento)).executar({ orcamentoId })
    assert.equal(orcamento.status, StatusOrcamento.CANCELADO)
    assert.equal(cobranca!.status, StatusPagamento.CANCELADO)
    assert.equal(cobranca!.pagamentoId, pagamentoId)
    const cancelado = await publicada('OrcamentoCancelado')
    assert.deepEqual(cancelado.dados, { orcamentoId })
    assert.equal(cancelado.causadaPor, mensagem.id)
    await assertContratos(assert)
  })

  test('CancelarOrcamento de orçamento encerrado ou desconhecido ainda responde', async ({
    assert,
  }) => {
    const gerado = await gerarOrcamento()
    relogio.avancarHoras(200)
    await (await fazer(ExpirarOrcamentosVencidos)).executar()
    await receber(
      comando('CancelarOrcamento', gerado.ordemServicoId, {
        orcamentoId: gerado.orcamentoId,
        motivo: 'x',
      })
    )
    const desconhecido = randomUUID()
    await receber(
      comando('CancelarOrcamento', randomUUID(), { orcamentoId: desconhecido, motivo: 'x' })
    )

    const cancelados = (await mensagensPublicadas()).filter((m) => m.tipo === 'OrcamentoCancelado')
    assert.deepEqual(
      cancelados.map((m) => m.dados.orcamentoId),
      [gerado.orcamentoId, desconhecido]
    )
    const { orcamento } = await (
      await fazer(ObterOrcamento)
    ).executar({
      orcamentoId: gerado.orcamentoId,
    })
    assert.equal(orcamento.status, StatusOrcamento.EXPIRADO)
  })
})

test.group('Prazos', (group) => {
  prepararBanco(group)

  test('orçamento sem decisão expira e publica OrcamentoExpirado', async ({ assert }) => {
    const gerado = await gerarOrcamento()
    const expirar = await fazer(ExpirarOrcamentosVencidos)
    relogio.avancarHoras(167)
    assert.equal(await expirar.executar(), 0)
    relogio.avancarHoras(1)
    assert.equal(await expirar.executar(), 1)
    assert.equal(await expirar.executar(), 0)
    assert.deepEqual((await publicada('OrcamentoExpirado')).dados, {
      orcamentoId: gerado.orcamentoId,
    })
    await assertContratos(assert)
  })

  test('cobrança não paga expira e publica PagamentoRecusado EXPIRADO', async ({ assert }) => {
    const { pagamentoId } = await aprovado()
    const expirar = await fazer(ExpirarCobrancasVencidas)
    relogio.avancarHoras(23)
    assert.equal(await expirar.executar(), 0)
    relogio.avancarHoras(1)
    assert.equal(await expirar.executar(), 1)
    assert.deepEqual((await publicada('PagamentoRecusado')).dados, {
      pagamentoId,
      motivo: 'EXPIRADO',
    })
    await assertContratos(assert)
  })
})
