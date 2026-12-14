import type { ApplicationService } from '@adonisjs/core/types'
import { UnidadeDeTrabalhoLucid } from '#shared/frameworks-drivers/banco/unidade-de-trabalho-lucid'
import {
  CaixaDeSaidaSql,
  RegistroDeMensagensProcessadasSql,
  RETENCAO_EM_DIAS,
} from '#shared/frameworks-drivers/banco/caixa-de-saida-sql'
import { RelogioDoSistema } from '#shared/frameworks-drivers/relogio-do-sistema'
import { ProcessadorDeMensagens } from '#shared/use-cases/processador-de-mensagens'
import { PublicarPendentes } from '#shared/use-cases/publicar-pendentes'
import { ConsumirMensagens } from '#shared/use-cases/consumir-mensagens'
import { MonitorarFilas, type FilaMonitorada } from '#shared/use-cases/monitorar-filas'
import type { PublicadorDeMensagens } from '#shared/use-cases/caixa-de-saida'
import { PublicadorEmMemoria } from '#shared/frameworks-drivers/mensageria/publicador-em-memoria'
import { Trabalhador } from '#shared/frameworks-drivers/mensageria/trabalhador'
import { registrarOrcamentos } from '#modulos/orcamentos/frameworks-drivers/fabrica'
import { registrarPagamentos } from '#modulos/pagamentos/frameworks-drivers/fabrica'
import { CancelarOrcamento, GerarOrcamento } from '#modulos/orcamentos/use-cases/comandos-da-saga'
import { ExpirarOrcamentosVencidos } from '#modulos/orcamentos/use-cases/decisao-do-cliente'
import {
  AoReceberCancelarOrcamento,
  AoReceberGerarOrcamento,
} from '#modulos/orcamentos/interface-adapters/mensagens/manipuladores'
import { EstornarPagamento } from '#modulos/pagamentos/use-cases/estorno'
import {
  ExpirarCobrancasVencidas,
  GerarCobrancasPendentes,
} from '#modulos/pagamentos/use-cases/cobranca'
import { AoReceberEstornarPagamento } from '#modulos/pagamentos/interface-adapters/mensagens/manipuladores'

/** Variável de ambiente obrigatória para o driver escolhido. */
function exigir(nome: string, valor: string | undefined): string {
  if (!valor)
    throw new Error(`Variável de ambiente ${nome} é obrigatória para o driver configurado.`)
  return valor
}

/**
 * Provider raiz: pluga no ciclo de vida do AdonisJS a persistência, a
 * mensageria e as composition roots de cada bounded context.
 *
 * Mensageria (`MENSAGERIA_DRIVER`): `memoria` (sem broker, testes e local) ou
 * `aws` (tópico SNS e fila SQS do ambiente).
 */
export default class ProvedorDeModulos {
  private trabalhadores: Trabalhador[] = []

  constructor(protected app: ApplicationService) {}

  register() {
    const c = this.app.container

    // --- Persistência (PostgreSQL) -----------------------------------------
    c.singleton(UnidadeDeTrabalhoLucid, () => new UnidadeDeTrabalhoLucid())
    c.singleton(RelogioDoSistema, () => new RelogioDoSistema())

    // --- Mensageria: caixa de saída e consumidor idempotente ----------------
    c.singleton(CaixaDeSaidaSql, async () => {
      const { rastreamento } = await import('#shared/frameworks-drivers/mensageria/fabrica')
      return new CaixaDeSaidaSql(rastreamento)
    })
    c.singleton(RegistroDeMensagensProcessadasSql, () => new RegistroDeMensagensProcessadasSql())
    c.singleton(PublicadorEmMemoria, () => new PublicadorEmMemoria())
    c.singleton(PublicarPendentes, async (r) => {
      const { default: env } = await import('#start/env')
      let publicador: PublicadorDeMensagens
      if (env.get('MENSAGERIA_DRIVER', 'memoria') === 'aws') {
        const { PublicadorSns } =
          await import('#shared/frameworks-drivers/mensageria/publicador-sns')
        publicador = new PublicadorSns(exigir('SNS_TOPICO_ARN', env.get('SNS_TOPICO_ARN')))
      } else {
        publicador = await r.make(PublicadorEmMemoria)
      }
      return new PublicarPendentes(await r.make(CaixaDeSaidaSql), publicador)
    })
    c.singleton(ProcessadorDeMensagens, async (r) => {
      const processador = new ProcessadorDeMensagens(
        await r.make(RegistroDeMensagensProcessadasSql),
        await r.make(UnidadeDeTrabalhoLucid)
      )
      // Comandos da Saga atendidos por este serviço (ADR 0008).
      processador.registrar(new AoReceberGerarOrcamento(await r.make(GerarOrcamento)))
      processador.registrar(new AoReceberCancelarOrcamento(await r.make(CancelarOrcamento)))
      processador.registrar(new AoReceberEstornarPagamento(await r.make(EstornarPagamento)))
      return processador
    })

    // --- Bounded contexts ---------------------------------------------------
    registrarPagamentos(this.app)
    registrarOrcamentos(this.app)
  }

  /**
   * Com o servidor HTTP no ar, inicia os laços de segundo plano:
   * - prazos: expira orçamentos e cobranças vencidos, retenta cobranças que não
   *   chegaram ao Mercado Pago e apaga mensagens antigas;
   * - com a mensageria real: publicador da caixa de saída e consumidor da fila.
   */
  async ready() {
    if (this.app.getEnvironment() !== 'web') return
    const { default: env } = await import('#start/env')
    const { default: logger } = await import('@adonisjs/core/services/logger')
    const c = this.app.container

    const aoFalhar = (nome: string, erro: unknown) =>
      logger.error({ err: erro, trabalhador: nome }, 'falha em rodada de segundo plano')

    const expirarOrcamentos = await c.make(ExpirarOrcamentosVencidos)
    const expirarCobrancas = await c.make(ExpirarCobrancasVencidas)
    const gerarCobrancas = await c.make(GerarCobrancasPendentes)
    const caixaDeSaida = await c.make(CaixaDeSaidaSql)
    const processadas = await c.make(RegistroDeMensagensProcessadasSql)
    this.trabalhadores.push(
      new Trabalhador(
        'prazos',
        async () => {
          await expirarOrcamentos.executar()
          await expirarCobrancas.executar()
          const { falhas } = await gerarCobrancas.executar()
          for (const falha of falhas) aoFalhar('prazos: cobrança pendente', falha)
          const limite = new Date(Date.now() - RETENCAO_EM_DIAS * 24 * 60 * 60 * 1000)
          await caixaDeSaida.removerPublicadasAntesDe(limite)
          await processadas.removerAntesDe(limite)
        },
        { intervaloMs: 30_000, esperaAposErroMs: 30_000, aoFalhar }
      )
    )

    if (env.get('MENSAGERIA_DRIVER', 'memoria') === 'aws') {
      const { FilaSqs } = await import('#shared/frameworks-drivers/mensageria/fila-sqs')
      const { rastreamento } = await import('#shared/frameworks-drivers/mensageria/fabrica')
      const publicarPendentes = await c.make(PublicarPendentes)
      const consumirMensagens = new ConsumirMensagens(
        new FilaSqs(exigir('SQS_FILA_URL', env.get('SQS_FILA_URL'))),
        await c.make(ProcessadorDeMensagens),
        rastreamento,
        { falha: (mensagem, detalhes) => logger.error(detalhes, mensagem) }
      )
      this.trabalhadores.push(
        new Trabalhador('publicador', () => publicarPendentes.executar(), {
          intervaloMs: 500,
          esperaAposErroMs: 5000,
          aoFalhar,
        }),
        // A própria fila faz a espera (long polling), então não há intervalo.
        new Trabalhador('consumidor', () => consumirMensagens.executar(), {
          intervaloMs: 0,
          esperaAposErroMs: 5000,
          aoFalhar,
        })
      )

      // Profundidade da fila e da DLQ para o painel e o alerta de mensagens na
      // DLQ (etapa 8). Sem a URL da DLQ, mede só a fila principal.
      const { MedidorSqs } = await import('#shared/frameworks-drivers/mensageria/medidor-sqs')
      const { telemetria } = await import('#shared/frameworks-drivers/telemetria/fabrica')
      const filas: FilaMonitorada[] = [
        { papel: 'principal', medidor: new MedidorSqs(env.get('SQS_FILA_URL')!) },
      ]
      const dlq = env.get('SQS_DLQ_URL')
      if (dlq) filas.push({ papel: 'dlq', medidor: new MedidorSqs(dlq) })
      const monitorarFilas = new MonitorarFilas('billing', filas, telemetria)
      this.trabalhadores.push(
        new Trabalhador('filas', () => monitorarFilas.executar(), {
          intervaloMs: 60_000,
          esperaAposErroMs: 60_000,
          aoFalhar,
        })
      )
    }

    for (const trabalhador of this.trabalhadores) trabalhador.iniciar()
    logger.info(
      { trabalhadores: this.trabalhadores.map((t) => t.nome) },
      'laços de segundo plano iniciados'
    )
  }

  /** Espera as rodadas em curso terminarem antes de o processo encerrar. */
  async shutdown() {
    await Promise.all(this.trabalhadores.map((trabalhador) => trabalhador.parar()))
  }
}
