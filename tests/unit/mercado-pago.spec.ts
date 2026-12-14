import { createHmac } from 'node:crypto'
import { test } from '@japa/runner'
import { GatewayMercadoPago } from '#modulos/pagamentos/frameworks-drivers/mercado-pago/gateway-mercado-pago'
import { VerificadorDeWebhookMercadoPago } from '#modulos/pagamentos/frameworks-drivers/mercado-pago/assinatura-do-webhook'
import {
  GatewayComSimulacao,
  GatewaySimulado,
  PREFIXO_SIMULADO,
} from '#modulos/pagamentos/frameworks-drivers/mercado-pago/gateway-simulado'
import { FalhaNoGatewayDePagamentos } from '#modulos/pagamentos/use-cases/ports/gateway-de-pagamentos'
import { capturarErro } from '#tests/helpers/erros'

interface Chamada {
  url: string
  metodo: string
  cabecalhos: Record<string, string>
  corpo: any
}

/** `fetch` falso: registra a chamada e devolve a resposta programada. */
function fetchFalso(status: number, corpo: unknown) {
  const chamadas: Chamada[] = []
  const fetch = (async (url: string, init: RequestInit) => {
    chamadas.push({
      url,
      metodo: String(init.method),
      cabecalhos: init.headers as Record<string, string>,
      corpo: init.body ? JSON.parse(String(init.body)) : undefined,
    })
    return new Response(typeof corpo === 'string' ? corpo : JSON.stringify(corpo), { status })
  }) as unknown as typeof globalThis.fetch
  return { fetch, chamadas }
}

const gateway = (fetch: typeof globalThis.fetch) =>
  new GatewayMercadoPago({
    accessToken: 'TEST-token',
    urlPublica: 'https://oficina.test',
    baseUrl: 'https://mp.test',
    fetch,
  })

const COBRANCA = {
  pagamentoId: 'a1b2c3d4-0000-4000-8000-000000000001',
  descricao: 'Orçamento da OS',
  valorCentavos: 43980,
  expiraEm: new Date('2026-12-15T12:00:00.000Z'),
  pagador: { nome: 'Maria', email: 'maria@cliente.test' },
}

test.group('Gateway Mercado Pago', () => {
  test('cria a preferência com valor, referência externa, webhook e validade', async ({
    assert,
  }) => {
    const { fetch, chamadas } = fetchFalso(201, {
      id: 'pref-123',
      init_point: 'https://www.mercadopago.com.br/checkout/v1/redirect?pref_id=pref-123',
    })
    const criada = await gateway(fetch).criarCobranca(COBRANCA)

    assert.deepEqual(criada, {
      preferenciaId: 'pref-123',
      link: 'https://www.mercadopago.com.br/checkout/v1/redirect?pref_id=pref-123',
    })
    const [chamada] = chamadas
    assert.equal(chamada.url, 'https://mp.test/checkout/preferences')
    assert.equal(chamada.metodo, 'POST')
    assert.equal(chamada.cabecalhos.Authorization, 'Bearer TEST-token')
    assert.equal(chamada.cabecalhos['X-Idempotency-Key'], `preferencia-${COBRANCA.pagamentoId}`)
    assert.deepEqual(chamada.corpo.items, [
      {
        id: COBRANCA.pagamentoId,
        title: 'Orçamento da OS',
        quantity: 1,
        unit_price: 439.8,
        currency_id: 'BRL',
      },
    ])
    assert.equal(chamada.corpo.external_reference, COBRANCA.pagamentoId)
    assert.equal(
      chamada.corpo.notification_url,
      'https://oficina.test/billing/webhooks/mercado-pago'
    )
    assert.isTrue(chamada.corpo.expires)
    assert.equal(chamada.corpo.expiration_date_to, '2026-12-15T12:00:00.000Z')
    assert.notProperty(chamada.corpo.payer, 'email')
  })

  test('resposta sem link é falha transitória', async ({ assert }) => {
    const erro = await capturarErro(() =>
      gateway(fetchFalso(201, { id: 'x' }).fetch).criarCobranca(COBRANCA)
    )
    assert.instanceOf(erro, FalhaNoGatewayDePagamentos)
    assert.isFalse((erro as FalhaNoGatewayDePagamentos).definitiva)
  })

  test('consulta o pagamento e traduz a situação e o valor', async ({ assert }) => {
    const casos: Array<[string, string]> = [
      ['approved', 'APROVADO'],
      ['rejected', 'RECUSADO'],
      ['cancelled', 'RECUSADO'],
      ['in_process', 'PENDENTE'],
      ['refunded', 'DEVOLVIDO'],
      ['desconhecido', 'PENDENTE'],
    ]
    for (const [status, situacao] of casos) {
      const { fetch, chamadas } = fetchFalso(200, {
        id: 987,
        status,
        external_reference: COBRANCA.pagamentoId,
        transaction_amount: 439.8,
      })
      const externo = await gateway(fetch).consultarPagamento('987')
      assert.deepEqual(externo, {
        idExterno: '987',
        pagamentoId: COBRANCA.pagamentoId,
        situacao: situacao as never,
        valorCentavos: 43980,
      })
      assert.equal(chamadas[0].url, 'https://mp.test/v1/payments/987')
      assert.equal(chamadas[0].metodo, 'GET')
      assert.notProperty(chamadas[0].cabecalhos, 'Content-Type')
    }
  })

  test('pagamento sem referência externa não é nosso', async ({ assert }) => {
    const { fetch } = fetchFalso(200, { id: 1, status: 'approved', transaction_amount: 1 })
    assert.isNull((await gateway(fetch).consultarPagamento('1')).pagamentoId)
  })

  test('estorno integral com chave de idempotência', async ({ assert }) => {
    const { fetch, chamadas } = fetchFalso(201, { id: 555, status: 'approved' })
    const estorno = await gateway(fetch).estornar({
      idExterno: '987',
      chaveDeIdempotencia: 'estorno-x',
    })
    assert.deepEqual(estorno, { idEstorno: '555' })
    assert.equal(chamadas[0].url, 'https://mp.test/v1/payments/987/refunds')
    assert.deepEqual(chamadas[0].corpo, {})
    assert.equal(chamadas[0].cabecalhos['X-Idempotency-Key'], 'estorno-x')
  })

  test('4xx é recusa definitiva; 5xx, 429 e 408 são transitórias', async ({ assert }) => {
    for (const [status, definitiva] of [
      [400, true],
      [404, true],
      [500, false],
      [429, false],
      [408, false],
    ] as const) {
      const erro = await capturarErro(() =>
        gateway(fetchFalso(status, { message: 'erro' }).fetch).consultarPagamento('1')
      )
      assert.instanceOf(erro, FalhaNoGatewayDePagamentos)
      assert.equal((erro as FalhaNoGatewayDePagamentos).definitiva, definitiva, `HTTP ${status}`)
      assert.include((erro as Error).message, String(status))
    }
  })

  test('rede fora do ar e resposta que não é JSON são transitórias', async ({ assert }) => {
    const semRede = (async () => {
      throw new Error('ECONNRESET')
    }) as unknown as typeof globalThis.fetch
    const erroDeRede = await capturarErro(() => gateway(semRede).consultarPagamento('1'))
    assert.include((erroDeRede as Error).message, 'ECONNRESET')
    assert.isFalse((erroDeRede as FalhaNoGatewayDePagamentos).definitiva)

    const html = await capturarErro(() =>
      gateway(fetchFalso(200, '<html>').fetch).consultarPagamento('1')
    )
    assert.isFalse((html as FalhaNoGatewayDePagamentos).definitiva)
  })

  test('usa a API pública e o fetch global por padrão', ({ assert }) => {
    const padrao = new GatewayMercadoPago({ accessToken: 't', urlPublica: 'https://x' })
    assert.instanceOf(padrao, GatewayMercadoPago)
  })
})

test.group('Assinatura do webhook do Mercado Pago', () => {
  const SEGREDO = 'segredo-do-webhook'
  const assinar = (manifesto: string, segredo = SEGREDO) =>
    createHmac('sha256', segredo).update(manifesto).digest('hex')

  test('monta o texto assinado na ordem id, request-id, ts e omite o que falta', ({ assert }) => {
    const manifesto = VerificadorDeWebhookMercadoPago.manifesto
    assert.equal(
      manifesto({ assinatura: '', idDoRecurso: '123', idDaRequisicao: 'req-1' }, '1700'),
      'id:123;request-id:req-1;ts:1700;'
    )
    assert.equal(
      manifesto({ assinatura: '', idDoRecurso: undefined, idDaRequisicao: ' ' }, '1700'),
      'ts:1700;'
    )
  })

  test('aceita a assinatura correta e recusa as demais', ({ assert }) => {
    const verificador = new VerificadorDeWebhookMercadoPago(SEGREDO)
    const v1 = assinar('id:123;request-id:req-1;ts:1700;')
    const cabecalhos = { idDoRecurso: '123', idDaRequisicao: 'req-1' }

    assert.isTrue(verificador.valido({ ...cabecalhos, assinatura: `ts=1700,v1=${v1}` }))
    assert.isTrue(verificador.valido({ ...cabecalhos, assinatura: ` TS=1700 , v1=${v1}, x ` }))
    assert.isFalse(
      verificador.valido({ ...cabecalhos, idDoRecurso: '124', assinatura: `ts=1700,v1=${v1}` })
    )
    assert.isFalse(verificador.valido({ ...cabecalhos, assinatura: `ts=1701,v1=${v1}` }))
    assert.isFalse(verificador.valido({ ...cabecalhos, assinatura: `ts=1700,v1=${v1.slice(2)}` }))
    assert.isFalse(verificador.valido({ ...cabecalhos, assinatura: `v1=${v1}` }))
    assert.isFalse(verificador.valido({ ...cabecalhos, assinatura: `ts=abc,v1=${v1}` }))
    assert.isFalse(verificador.valido({ ...cabecalhos, assinatura: 'ts=1700' }))
    assert.isFalse(verificador.valido({ ...cabecalhos, assinatura: undefined }))
    assert.isFalse(
      verificador.valido({
        ...cabecalhos,
        assinatura: `ts=1700,v1=${assinar('id:123;request-id:req-1;ts:1700;', 'outro')}`,
      })
    )
  })

  test('sem segredo configurado, nenhuma notificação é aceita', ({ assert }) => {
    const v1 = assinar('ts:1700;')
    assert.isFalse(
      new VerificadorDeWebhookMercadoPago(undefined).valido({
        assinatura: `ts=1700,v1=${v1}`,
        idDoRecurso: undefined,
        idDaRequisicao: undefined,
      })
    )
  })
})

test.group('Gateway simulado', () => {
  test('cria cobrança com link do próprio serviço e estorna localmente', async ({ assert }) => {
    const simulado = new GatewaySimulado('https://billing.test')
    const criada = await simulado.criarCobranca(COBRANCA)
    assert.equal(
      criada.link,
      `https://billing.test/billing/payments/${COBRANCA.pagamentoId}/checkout`
    )
    assert.isTrue(criada.preferenciaId.startsWith(PREFIXO_SIMULADO))
    assert.lengthOf(simulado.cobrancas, 1)

    const estorno = await simulado.estornar({ idExterno: 'SIMULADO-1' })
    assert.isTrue(estorno.idEstorno.startsWith(`${PREFIXO_SIMULADO}ESTORNO-`))
    assert.deepEqual(simulado.estornos, ['SIMULADO-1'])

    const consulta = await capturarErro(() => simulado.consultarPagamento('1'))
    assert.isTrue((consulta as FalhaNoGatewayDePagamentos).definitiva)
  })

  test('falha programada acontece uma vez', async ({ assert }) => {
    const simulado = new GatewaySimulado('https://billing.test')
    simulado.proximaFalha = new FalhaNoGatewayDePagamentos('fora do ar', false)
    assert.instanceOf(
      await capturarErro(() => simulado.criarCobranca(COBRANCA)),
      FalhaNoGatewayDePagamentos
    )
    await simulado.criarCobranca(COBRANCA)
    assert.lengthOf(simulado.cobrancas, 1)
  })

  test('pagamentos simulados são estornados sem chamar o provedor real', async ({ assert }) => {
    const { fetch, chamadas } = fetchFalso(201, {
      id: '9',
      init_point: 'https://mp/9',
      status: 'approved',
      transaction_amount: 1,
      external_reference: 'x',
    })
    const simulado = new GatewaySimulado('https://billing.test')
    const composto = new GatewayComSimulacao(gateway(fetch), simulado)

    await composto.estornar({ idExterno: `${PREFIXO_SIMULADO}abc`, chaveDeIdempotencia: 'k' })
    assert.lengthOf(chamadas, 0)
    assert.deepEqual(simulado.estornos, [`${PREFIXO_SIMULADO}abc`])

    await composto.estornar({ idExterno: '123', chaveDeIdempotencia: 'k' })
    await composto.criarCobranca(COBRANCA)
    await composto.consultarPagamento('9')
    assert.deepEqual(
      chamadas.map((c) => c.url),
      [
        'https://mp.test/v1/payments/123/refunds',
        'https://mp.test/checkout/preferences',
        'https://mp.test/v1/payments/9',
      ]
    )
  })
})
