import { randomUUID } from 'node:crypto'
import { test } from '@japa/runner'
import { ErroDeValidacao, RegraDeNegocioViolada } from '#shared/entities/erros'
import { Dinheiro } from '#shared/entities/objetos-de-valor/dinheiro'
import { Orcamento, StatusOrcamento } from '#modulos/orcamentos/entities/orcamento'
import { ItemDoOrcamento } from '#modulos/orcamentos/entities/item-do-orcamento'
import { CalculadoraOrcamento } from '#modulos/orcamentos/entities/servicos/calculadora-orcamento'

const AGORA = new Date('2026-12-14T12:00:00.000Z')
const depois = (horas: number) => new Date(AGORA.getTime() + horas * 3_600_000)

const item = (centavos: number, quantidade = 1, tipo: 'SERVICO' | 'PECA' = 'SERVICO') =>
  ItemDoOrcamento.criar({
    tipo,
    referenciaId: randomUUID(),
    descricao: ' Item ',
    precoUnitario: Dinheiro.deCentavos(centavos),
    quantidade,
  })

const gerar = (itens = [item(18000), item(12990, 2, 'PECA')]) =>
  Orcamento.gerar({
    ordemServicoId: randomUUID(),
    sagaId: randomUUID(),
    revisao: 1,
    cliente: { id: 'cliente-1', nome: 'Maria', email: null },
    itens,
    agora: AGORA,
    prazoEmHoras: 48,
  })

test.group('Orçamento', () => {
  test('soma serviços e peças e começa aguardando aprovação até o prazo', ({ assert }) => {
    const orcamento = gerar()
    assert.equal(orcamento.total.centavos, 43980)
    assert.equal(orcamento.status, StatusOrcamento.AGUARDANDO_APROVACAO)
    assert.equal(orcamento.expiraEm.toISOString(), depois(48).toISOString())
    assert.equal(orcamento.itens[0].descricao, 'Item')
    assert.equal(orcamento.itens[1].subtotal.centavos, 25980)
    assert.isTrue(orcamento.pertenceA('cliente-1'))
    assert.isFalse(orcamento.pertenceA('outro'))
  })

  test('calculadora soma zero quando não há itens', ({ assert }) => {
    assert.equal(CalculadoraOrcamento.calcular([]).centavos, 0)
  })

  test('valida revisão, itens e cliente', ({ assert }) => {
    const base = {
      ordemServicoId: randomUUID(),
      sagaId: randomUUID(),
      cliente: { id: 'c', nome: 'Maria', email: null },
      agora: AGORA,
      prazoEmHoras: 1,
    }
    assert.throws(() => Orcamento.gerar({ ...base, revisao: 0, itens: [item(1)] }), /revisão/)
    assert.throws(() => Orcamento.gerar({ ...base, revisao: 1, itens: [] }), /ao menos um item/)
    assert.throws(
      () =>
        Orcamento.gerar({
          ...base,
          revisao: 1,
          itens: [item(1)],
          cliente: { id: 'c', nome: ' ', email: null },
        }),
      /nome do cliente/
    )
  })

  test('valida os itens', ({ assert }) => {
    const props = {
      tipo: 'SERVICO' as const,
      referenciaId: randomUUID(),
      descricao: 'x',
      precoUnitario: Dinheiro.deCentavos(1),
      quantidade: 1,
    }
    assert.throws(
      () => ItemDoOrcamento.criar({ ...props, tipo: 'OUTRO' as never }),
      ErroDeValidacao
    )
    assert.throws(() => ItemDoOrcamento.criar({ ...props, descricao: '  ' }), /descrição/)
    assert.throws(() => ItemDoOrcamento.criar({ ...props, quantidade: 1.5 }), /quantidade/)
    assert.throws(() => ItemDoOrcamento.criar({ ...props, quantidade: 0 }), /quantidade/)
  })

  test('aprovar registra a decisão e é idempotente', ({ assert }) => {
    const orcamento = gerar()
    assert.isTrue(orcamento.aprovar(depois(1)))
    assert.equal(orcamento.status, StatusOrcamento.APROVADO)
    assert.equal(orcamento.decididoEm?.toISOString(), depois(1).toISOString())
    assert.isFalse(orcamento.aprovar(depois(2)))
    assert.throws(() => orcamento.recusar(depois(2)), RegraDeNegocioViolada)
  })

  test('recusar guarda o motivo (vazio vira nulo) e é idempotente', ({ assert }) => {
    const comMotivo = gerar()
    assert.isTrue(comMotivo.recusar(depois(1), '  caro  '))
    assert.equal(comMotivo.motivo, 'caro')
    assert.isFalse(comMotivo.recusar(depois(1)))
    assert.throws(() => comMotivo.aprovar(depois(1)), /não aguarda decisão/)

    const semMotivo = gerar()
    semMotivo.recusar(depois(1), '   ')
    assert.isNull(semMotivo.motivo)
  })

  test('não aceita decisão depois do prazo', ({ assert }) => {
    const orcamento = gerar()
    assert.throws(() => orcamento.aprovar(depois(48)), /prazo/)
    assert.throws(() => orcamento.recusar(depois(49)), /prazo/)
  })

  test('expira só depois do prazo e enquanto aguarda decisão', ({ assert }) => {
    const orcamento = gerar()
    assert.isFalse(orcamento.expirar(depois(47)))
    assert.isTrue(orcamento.expirar(depois(48)))
    assert.equal(orcamento.status, StatusOrcamento.EXPIRADO)
    assert.isFalse(orcamento.expirar(depois(50)))
  })

  test('cancelamento (compensação) vale para aguardando ou aprovado', ({ assert }) => {
    const aguardando = gerar()
    assert.isTrue(aguardando.cancelar(depois(1), 'Pagamento recusado'))
    assert.equal(aguardando.status, StatusOrcamento.CANCELADO)
    assert.equal(aguardando.motivo, 'Pagamento recusado')
    assert.isFalse(aguardando.cancelar(depois(2), 'de novo'))

    const aprovado = gerar()
    aprovado.aprovar(depois(1))
    assert.isTrue(aprovado.cancelar(depois(2), 'Peças indisponíveis'))

    const recusado = gerar()
    recusado.recusar(depois(1))
    assert.isFalse(recusado.cancelar(depois(2), 'compensação'))
    assert.equal(recusado.status, StatusOrcamento.RECUSADO)
  })
})
