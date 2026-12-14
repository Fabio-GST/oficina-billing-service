import { randomUUID } from 'node:crypto'
import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import db from '@adonisjs/lucid/services/db'
import { Dinheiro } from '#shared/entities/objetos-de-valor/dinheiro'
import { ConflitoDeConcorrencia } from '#shared/use-cases/conflito-de-concorrencia'
import { criarMensagem, type Mensagem } from '#shared/use-cases/mensagem'
import { PublicarPendentes } from '#shared/use-cases/publicar-pendentes'
import { PublicadorEmMemoria } from '#shared/frameworks-drivers/mensageria/publicador-em-memoria'
import { UnidadeDeTrabalhoLucid } from '#shared/frameworks-drivers/banco/unidade-de-trabalho-lucid'
import {
  CaixaDeSaidaSql,
  RegistroDeMensagensProcessadasSql,
} from '#shared/frameworks-drivers/banco/caixa-de-saida-sql'
import { ehViolacaoDeUnicidade, lerDataOpcional } from '#shared/frameworks-drivers/banco/sql'
import { Orcamento, StatusOrcamento } from '#modulos/orcamentos/entities/orcamento'
import { ItemDoOrcamento } from '#modulos/orcamentos/entities/item-do-orcamento'
import { RepositorioDeOrcamentosSql } from '#modulos/orcamentos/interface-adapters/gateways/repositorio-de-orcamentos-sql'
import { Pagamento, StatusPagamento } from '#modulos/pagamentos/entities/pagamento'
import { RepositorioDePagamentosSql } from '#modulos/pagamentos/interface-adapters/gateways/repositorio-de-pagamentos-sql'
import { prepararBanco } from '#tests/helpers/billing'
import { capturarErro } from '#tests/helpers/erros'

const AGORA = new Date('2026-12-14T12:00:00.000Z')
const depois = (horas: number) => new Date(AGORA.getTime() + horas * 3_600_000)
const contexto = () => ({ sagaId: randomUUID(), ordemServicoId: randomUUID() })
const mensagem = (tipo: string) => criarMensagem(tipo, contexto(), {}) as Mensagem

const novoOrcamento = (
  opcoes: { clienteId?: string; revisao?: number; ordemServicoId?: string } = {}
) =>
  Orcamento.gerar({
    ordemServicoId: opcoes.ordemServicoId ?? randomUUID(),
    sagaId: randomUUID(),
    revisao: opcoes.revisao ?? 1,
    cliente: { id: opcoes.clienteId ?? 'cliente-1', nome: 'Maria', email: 'maria@cliente.test' },
    itens: [
      ItemDoOrcamento.criar({
        tipo: 'PECA',
        referenciaId: randomUUID(),
        descricao: 'Pastilha',
        precoUnitario: Dinheiro.deCentavos(12990),
        quantidade: 2,
      }),
    ],
    agora: AGORA,
    prazoEmHoras: 24,
  })

const novoPagamento = () =>
  Pagamento.abrir({
    orcamentoId: randomUUID(),
    ordemServicoId: randomUUID(),
    sagaId: randomUUID(),
    valor: Dinheiro.deCentavos(25980),
    descricao: 'Orçamento',
    pagador: { nome: 'Maria', email: null },
    agora: AGORA,
    prazoEmHoras: 24,
  })

test.group('Caixa de saída e consumidor em SQL', (group) => {
  prepararBanco(group)

  test('mensagem registrada fica pendente com o contexto de rastreamento', async ({ assert }) => {
    const caixa = await app.container.make(CaixaDeSaidaSql)
    const m = mensagem('OrcamentoGerado')
    await caixa.registrar(m)
    const [pendente] = await caixa.pendentes(10)
    assert.deepEqual(pendente.mensagem, m)
    assert.deepEqual(pendente.rastreamento, {})
  })

  test('registro na unidade de trabalho só vale se ela confirmar', async ({ assert }) => {
    const caixa = await app.container.make(CaixaDeSaidaSql)
    const unidade = await app.container.make(UnidadeDeTrabalhoLucid)
    await capturarErro(() =>
      unidade.executar(async () => {
        await caixa.registrar(mensagem('A'))
        throw new Error('desfaz')
      })
    )
    assert.lengthOf(await caixa.pendentes(10), 0)

    // Unidades aninhadas compartilham a transação.
    await unidade.executar(() => unidade.executar(() => caixa.registrar(mensagem('B'))))
    assert.lengthOf(await caixa.pendentes(10), 1)
  })

  test('publica na ordem de registro, respeita o limite e confirma', async ({ assert }) => {
    const caixa = await app.container.make(CaixaDeSaidaSql)
    for (const tipo of ['A', 'B', 'C']) await caixa.registrar(mensagem(tipo))
    const publicador = new PublicadorEmMemoria()
    const publicar = new PublicarPendentes(caixa, publicador)

    assert.equal(await publicar.executar(2), 2)
    assert.equal(await publicar.executar(2), 1)
    assert.equal(await publicar.executar(2), 0)
    assert.deepEqual(
      publicador.publicadas.map((m) => m.tipo),
      ['A', 'B', 'C']
    )
    const linhas = await db.from('mensagens_de_saida').whereNull('publicada_em')
    assert.lengthOf(linhas, 0)
  })

  test('falha do broker mantém as pendentes para nova tentativa', async ({ assert }) => {
    const caixa = await app.container.make(CaixaDeSaidaSql)
    for (let i = 0; i < 3; i++) await caixa.registrar(mensagem('A'))
    let chamadas = 0
    const instavel = {
      publicar: async () => {
        if (++chamadas === 2) throw new Error('SNS indisponível')
      },
    }
    const erro = await capturarErro(() => new PublicarPendentes(caixa, instavel).executar())
    assert.equal((erro as Error).message, 'SNS indisponível')
    assert.lengthOf(await caixa.pendentes(10), 2)
  })

  test('remove publicadas e processadas além da retenção', async ({ assert }) => {
    const caixa = await app.container.make(CaixaDeSaidaSql)
    const registro = await app.container.make(RegistroDeMensagensProcessadasSql)
    await caixa.registrar(mensagem('Antiga'))
    await caixa.registrar(mensagem('Pendente'))
    const [antiga] = await caixa.pendentes(1)
    await antiga.confirmar()
    await registro.marcar(randomUUID())

    const futuro = new Date(Date.now() + 60_000)
    assert.equal(await caixa.removerPublicadasAntesDe(futuro), 1)
    assert.equal(await registro.removerAntesDe(futuro), 1)
    assert.lengthOf(await caixa.pendentes(10), 1, 'pendente nunca é removida')
  })

  test('marcar o mesmo id duas vezes é conflito', async ({ assert }) => {
    const registro = await app.container.make(RegistroDeMensagensProcessadasSql)
    const id = randomUUID()
    assert.isFalse(await registro.jaProcessada(id))
    await registro.marcar(id)
    assert.isTrue(await registro.jaProcessada(id))
    assert.instanceOf(await capturarErro(() => registro.marcar(id)), ConflitoDeConcorrencia)
  })

  test('erro que não é de chave única é propagado como está', async ({ assert }) => {
    assert.isFalse(ehViolacaoDeUnicidade(new Error('outro')))
    assert.isFalse(ehViolacaoDeUnicidade(null))
    assert.isNull(lerDataOpcional(undefined))
    const erro = await capturarErro(() =>
      app.container
        .make(CaixaDeSaidaSql)
        .then((caixa) => caixa.registrar({ id: randomUUID() } as never))
    )
    assert.notInstanceOf(erro, ConflitoDeConcorrencia)
  })
})

test.group('Repositório de orçamentos', (group) => {
  prepararBanco(group)

  test('grava e reconstitui o orçamento com itens e datas', async ({ assert }) => {
    const repositorio = await app.container.make(RepositorioDeOrcamentosSql)
    const orcamento = novoOrcamento()
    await repositorio.salvar(orcamento)

    const lido = (await repositorio.buscarPorId(orcamento.id))!
    assert.equal(lido.total.centavos, 25980)
    assert.equal(lido.itens[0].descricao, 'Pastilha')
    assert.equal(lido.expiraEm.toISOString(), depois(24).toISOString())
    assert.deepEqual(lido.cliente, orcamento.cliente)
    assert.isNull(lido.decididoEm)

    lido.recusar(depois(1), 'caro')
    await repositorio.salvar(lido)
    const recusado = (await repositorio.buscarPorRevisao(orcamento.ordemServicoId, 1))!
    assert.equal(recusado.status, StatusOrcamento.RECUSADO)
    assert.equal(recusado.motivo, 'caro')
    assert.equal(recusado.decididoEm?.toISOString(), depois(1).toISOString())
    assert.isNull(await repositorio.buscarPorId(randomUUID()))
    assert.isNull(await repositorio.buscarPorRevisao(orcamento.ordemServicoId, 2))
  })

  test('gravação concorrente do mesmo orçamento falha em vez de sobrescrever', async ({
    assert,
  }) => {
    const repositorio = await app.container.make(RepositorioDeOrcamentosSql)
    const orcamento = novoOrcamento()
    await repositorio.salvar(orcamento)

    const primeiro = (await repositorio.buscarPorId(orcamento.id))!
    const segundo = (await repositorio.buscarPorId(orcamento.id))!
    primeiro.aprovar(depois(1))
    await repositorio.salvar(primeiro)
    segundo.recusar(depois(1))
    assert.instanceOf(await capturarErro(() => repositorio.salvar(segundo)), ConflitoDeConcorrencia)
    assert.equal((await repositorio.buscarPorId(orcamento.id))!.status, StatusOrcamento.APROVADO)
  })

  test('mesma revisão da mesma OS não é gravada duas vezes', async ({ assert }) => {
    const repositorio = await app.container.make(RepositorioDeOrcamentosSql)
    const ordemServicoId = randomUUID()
    await repositorio.salvar(novoOrcamento({ ordemServicoId }))
    const erro = await capturarErro(() => repositorio.salvar(novoOrcamento({ ordemServicoId })))
    assert.instanceOf(erro, ConflitoDeConcorrencia)
  })

  test('lista por filtro e encontra os vencidos', async ({ assert }) => {
    const repositorio = await app.container.make(RepositorioDeOrcamentosSql)
    const doCliente = novoOrcamento({ clienteId: 'cliente-a' })
    const aprovado = novoOrcamento({ clienteId: 'cliente-b' })
    aprovado.aprovar(depois(1))
    await repositorio.salvar(doCliente)
    await repositorio.salvar(aprovado)

    assert.deepEqual(
      (await repositorio.listar({ clienteId: 'cliente-a' })).map((o) => o.id),
      [doCliente.id]
    )
    assert.deepEqual(
      (await repositorio.listar({ status: StatusOrcamento.APROVADO })).map((o) => o.id),
      [aprovado.id]
    )
    assert.deepEqual(
      (await repositorio.listar({ ordemServicoId: aprovado.ordemServicoId })).map((o) => o.id),
      [aprovado.id]
    )
    assert.lengthOf(await repositorio.listar({}), 2)
    assert.lengthOf(await repositorio.vencidos(depois(23), 10), 0)
    assert.deepEqual(
      (await repositorio.vencidos(depois(24), 10)).map((o) => o.id),
      [doCliente.id]
    )
  })
})

test.group('Repositório de pagamentos', (group) => {
  prepararBanco(group)

  test('grava e reconstitui o pagamento em todas as etapas', async ({ assert }) => {
    const repositorio = await app.container.make(RepositorioDePagamentosSql)
    const pagamento = novoPagamento()
    await repositorio.salvar(pagamento)

    const lido = (await repositorio.buscarPorOrcamento(pagamento.orcamentoId))!
    lido.registrarCobranca({ preferenciaId: 'pref', link: 'https://mp.test/pref' })
    lido.registrarTentativaRecusada('a', 3)
    lido.confirmar({ idExterno: '111', valor: Dinheiro.deCentavos(25980), agora: depois(1) })
    lido.registrarEstornoAutomatico('222', 'est-auto', depois(2))
    lido.registrarEstorno('est-1', depois(3))
    await repositorio.salvar(lido)

    const final = (await repositorio.buscarPorId(pagamento.id))!
    assert.equal(final.status, StatusPagamento.ESTORNADO)
    assert.equal(final.linkDePagamento, 'https://mp.test/pref')
    assert.deepEqual(final.tentativasRecusadas, ['a'])
    assert.equal(final.estornosAutomaticos[0].idEstorno, 'est-auto')
    assert.equal(final.confirmadoEm?.toISOString(), depois(1).toISOString())
    assert.equal(final.estornadoEm?.toISOString(), depois(3).toISOString())
    assert.equal(final.notaFiscalNumero, lido.notaFiscalNumero)
    assert.equal(final.valor.centavos, 25980)
    assert.isNull(await repositorio.buscarPorId(randomUUID()))
    assert.isNull(await repositorio.buscarPorOrcamento(randomUUID()))
  })

  test('encontra as cobranças a gerar e as vencidas', async ({ assert }) => {
    const repositorio = await app.container.make(RepositorioDePagamentosSql)
    const semCobranca = novoPagamento()
    const comCobranca = novoPagamento()
    comCobranca.registrarCobranca({ preferenciaId: 'p', link: 'https://l' })
    const pago = novoPagamento()
    pago.confirmar({ idExterno: '1', valor: Dinheiro.deCentavos(25980), agora: AGORA })
    for (const p of [semCobranca, comCobranca, pago]) await repositorio.salvar(p)

    assert.deepEqual(
      (await repositorio.aguardandoCobranca(depois(1), 10)).map((p) => p.id),
      [semCobranca.id]
    )
    assert.lengthOf(await repositorio.aguardandoCobranca(depois(-1), 10), 0)
    assert.sameMembers(
      (await repositorio.vencidos(depois(24), 10)).map((p) => p.id),
      [semCobranca.id, comCobranca.id]
    )
  })
})
