import { randomUUID } from 'node:crypto'
import { test } from '@japa/runner'
import { RegraDeNegocioViolada } from '#shared/entities/erros'
import { Dinheiro } from '#shared/entities/objetos-de-valor/dinheiro'
import { Pagamento, StatusPagamento } from '#modulos/pagamentos/entities/pagamento'

const AGORA = new Date('2026-12-14T12:00:00.000Z')
const depois = (horas: number) => new Date(AGORA.getTime() + horas * 3_600_000)
const reais = (centavos: number) => Dinheiro.deCentavos(centavos)

const abrir = (centavos = 43980) =>
  Pagamento.abrir({
    orcamentoId: randomUUID(),
    ordemServicoId: randomUUID(),
    sagaId: randomUUID(),
    valor: reais(centavos),
    descricao: ' Orçamento ',
    pagador: { nome: 'Maria', email: null },
    agora: AGORA,
    prazoEmHoras: 24,
  })

const comCobranca = () => {
  const pagamento = abrir()
  pagamento.registrarCobranca({ preferenciaId: 'pref', link: 'https://mp.test/pref' })
  return pagamento
}

const confirmado = () => {
  const pagamento = comCobranca()
  pagamento.confirmar({ idExterno: '111', valor: reais(43980), agora: depois(1) })
  return pagamento
}

test.group('Pagamento', () => {
  test('abre aguardando a cobrança, com prazo de pagamento', ({ assert }) => {
    const pagamento = abrir()
    assert.equal(pagamento.status, StatusPagamento.AGUARDANDO_COBRANCA)
    assert.equal(pagamento.descricao, 'Orçamento')
    assert.equal(pagamento.expiraEm.toISOString(), depois(24).toISOString())
    assert.isTrue(pagamento.pendente)
    assert.throws(
      () =>
        Pagamento.abrir({
          orcamentoId: 'o',
          ordemServicoId: 'os',
          sagaId: 's',
          valor: reais(1),
          descricao: ' ',
          pagador: { nome: 'x', email: null },
          agora: AGORA,
          prazoEmHoras: 1,
        }),
      /descrição/
    )
  })

  test('orçamento sem valor é quitado na hora, com nota fiscal', ({ assert }) => {
    const pagamento = abrir(0)
    assert.equal(pagamento.status, StatusPagamento.CONFIRMADO)
    assert.isNull(pagamento.idExterno)
    assert.match(pagamento.notaFiscalNumero!, /^NF-20261214-[0-9A-F]{8}$/)
  })

  test('registra a cobrança uma única vez', ({ assert }) => {
    const pagamento = abrir()
    assert.isTrue(pagamento.registrarCobranca({ preferenciaId: 'p1', link: 'https://l/1' }))
    assert.isFalse(pagamento.registrarCobranca({ preferenciaId: 'p2', link: 'https://l/2' }))
    assert.equal(pagamento.status, StatusPagamento.AGUARDANDO_PAGAMENTO)
    assert.equal(pagamento.linkDePagamento, 'https://l/1')
    assert.equal(pagamento.preferenciaId, 'p1')
  })

  test('confirma, emite nota fiscal e reconhece a notificação repetida', ({ assert }) => {
    const pagamento = comCobranca()
    assert.equal(
      pagamento.confirmar({ idExterno: '111', valor: reais(43980), agora: depois(1) }),
      'confirmado'
    )
    assert.equal(pagamento.status, StatusPagamento.CONFIRMADO)
    assert.equal(pagamento.idExterno, '111')
    assert.equal(pagamento.confirmadoEm?.toISOString(), depois(1).toISOString())
    assert.isNotNull(pagamento.notaFiscalNumero)
    assert.equal(
      pagamento.confirmar({ idExterno: '111', valor: reais(43980), agora: depois(2) }),
      'repetido'
    )
  })

  test('recusa valor pago diferente do cobrado', ({ assert }) => {
    assert.throws(
      () => comCobranca().confirmar({ idExterno: '1', valor: reais(100), agora: AGORA }),
      RegraDeNegocioViolada
    )
  })

  test('segundo pagamento ou pagamento fora do prazo é tardio', ({ assert }) => {
    assert.equal(
      confirmado().confirmar({ idExterno: '222', valor: reais(43980), agora: depois(2) }),
      'tardio'
    )
    const expirado = comCobranca()
    expirado.expirar(depois(24))
    assert.equal(
      expirado.confirmar({ idExterno: '333', valor: reais(43980), agora: depois(25) }),
      'tardio'
    )
  })

  test('estorno automático de pagamento tardio é registrado uma vez', ({ assert }) => {
    const pagamento = confirmado()
    pagamento.registrarEstornoAutomatico('222', 'r1', depois(2))
    pagamento.registrarEstornoAutomatico('222', 'r2', depois(3))
    assert.deepEqual(pagamento.estornosAutomaticos, [
      { idExterno: '222', idEstorno: 'r1', em: depois(2).toISOString() },
    ])
    assert.equal(
      pagamento.confirmar({ idExterno: '222', valor: reais(43980), agora: depois(4) }),
      'repetido'
    )
    assert.equal(pagamento.status, StatusPagamento.CONFIRMADO)
  })

  test('tentativas recusadas encerram a cobrança ao atingir o limite', ({ assert }) => {
    const pagamento = comCobranca()
    assert.isFalse(pagamento.registrarTentativaRecusada('a', 2))
    assert.isFalse(
      pagamento.registrarTentativaRecusada('a', 2),
      'mesma tentativa não conta duas vezes'
    )
    assert.deepEqual(pagamento.tentativasRecusadas, ['a'])
    assert.isTrue(pagamento.registrarTentativaRecusada('b', 2))
    assert.equal(pagamento.status, StatusPagamento.RECUSADO)
    assert.equal(pagamento.motivo, 'RECUSADO')
    assert.isFalse(pagamento.registrarTentativaRecusada('c', 2))
  })

  test('expira só depois do prazo e enquanto pendente', ({ assert }) => {
    const pagamento = comCobranca()
    assert.isFalse(pagamento.expirar(depois(23)))
    assert.isTrue(pagamento.expirar(depois(24)))
    assert.equal(pagamento.status, StatusPagamento.EXPIRADO)
    assert.equal(pagamento.motivo, 'EXPIRADO')
    assert.isFalse(confirmado().expirar(depois(30)))
  })

  test('cancela apenas cobrança não paga', ({ assert }) => {
    const pagamento = comCobranca()
    assert.isTrue(pagamento.cancelar('Orçamento cancelado'))
    assert.equal(pagamento.status, StatusPagamento.CANCELADO)
    assert.isFalse(pagamento.cancelar('de novo'))
    assert.isFalse(confirmado().cancelar('não'))
  })

  test('estorno só de pagamento confirmado, uma vez', ({ assert }) => {
    const pagamento = confirmado()
    assert.isTrue(pagamento.registrarEstorno('est-1', depois(3)))
    assert.equal(pagamento.status, StatusPagamento.ESTORNADO)
    assert.equal(pagamento.estornoIdExterno, 'est-1')
    assert.equal(pagamento.estornadoEm?.toISOString(), depois(3).toISOString())
    assert.isFalse(pagamento.registrarEstorno('est-2', depois(4)))
    assert.throws(() => comCobranca().registrarEstorno('x', AGORA), /Só um pagamento confirmado/)
  })

  test('falha no estorno exige pagamento confirmado e é registrada uma vez', ({ assert }) => {
    const pagamento = confirmado()
    assert.isTrue(pagamento.registrarFalhaNoEstorno('recusado pelo provedor'))
    assert.equal(pagamento.status, StatusPagamento.ESTORNO_FALHOU)
    assert.equal(pagamento.motivo, 'recusado pelo provedor')
    assert.isFalse(pagamento.registrarFalhaNoEstorno('outra'))
    assert.throws(() => comCobranca().registrarFalhaNoEstorno('x'), RegraDeNegocioViolada)
  })
})
