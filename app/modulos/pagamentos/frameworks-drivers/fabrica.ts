import type { ApplicationService } from '@adonisjs/core/types'
import { UnidadeDeTrabalhoLucid } from '#shared/frameworks-drivers/banco/unidade-de-trabalho-lucid'
import { CaixaDeSaidaSql } from '#shared/frameworks-drivers/banco/caixa-de-saida-sql'
import { RelogioDoSistema } from '#shared/frameworks-drivers/relogio-do-sistema'
import { parametrosDoBilling } from '#shared/frameworks-drivers/configuracao'
import { servicoDeNotificacao } from '#shared/frameworks-drivers/notificacao/fabrica'
import { RepositorioDePagamentosSql } from '../interface-adapters/gateways/repositorio-de-pagamentos-sql.js'
import {
  AbrirCobranca,
  CancelarCobrancaPendente,
  ExpirarCobrancasVencidas,
  GerarCobranca,
  GerarCobrancasPendentes,
} from '../use-cases/cobranca.js'
import {
  AplicarSituacaoDoPagamento,
  ProcessarNotificacaoDePagamento,
} from '../use-cases/confirmacao.js'
import { EstornarPagamento } from '../use-cases/estorno.js'
import { ObterPagamento, ObterPagamentoDoOrcamento } from '../use-cases/consultas.js'
import { GatewayComSimulacao, GatewaySimulado } from './mercado-pago/gateway-simulado.js'
import { VerificadorDeWebhookMercadoPago } from './mercado-pago/assinatura-do-webhook.js'
import { ConfiguracaoDaSimulacao } from './configuracao-da-simulacao.js'

/**
 * Composition root do módulo de pagamentos. Com `MERCADO_PAGO_ACCESS_TOKEN`,
 * a cobrança vai ao Mercado Pago; sem ele, é simulada (desenvolvimento e
 * testes). Em ambos os casos, pagamentos criados pela simulação de webhook
 * são estornados localmente.
 */
export function registrarPagamentos(app: ApplicationService) {
  const c = app.container

  c.singleton(RepositorioDePagamentosSql, () => new RepositorioDePagamentosSql())
  c.singleton(GatewaySimulado, async () => {
    const { urlPublica } = await parametrosDoBilling()
    return new GatewaySimulado(urlPublica)
  })
  c.singleton(GatewayComSimulacao, async (r) => {
    const parametros = await parametrosDoBilling()
    const simulado = await r.make(GatewaySimulado)
    if (!parametros.mercadoPagoAccessToken) return new GatewayComSimulacao(simulado, simulado)
    const { GatewayMercadoPago } = await import('./mercado-pago/gateway-mercado-pago.js')
    const real = new GatewayMercadoPago({
      accessToken: parametros.mercadoPagoAccessToken,
      urlPublica: parametros.urlPublica,
    })
    return new GatewayComSimulacao(real, simulado)
  })
  c.singleton(VerificadorDeWebhookMercadoPago, async () => {
    const { mercadoPagoWebhookSegredo } = await parametrosDoBilling()
    return new VerificadorDeWebhookMercadoPago(mercadoPagoWebhookSegredo)
  })
  c.singleton(ConfiguracaoDaSimulacao, async () => {
    const { simulacaoSegredo } = await parametrosDoBilling()
    return new ConfiguracaoDaSimulacao(simulacaoSegredo)
  })

  const repositorio = RepositorioDePagamentosSql
  const parametrosDeCobranca = async () => {
    const p = await parametrosDoBilling()
    return {
      prazoPagamentoHoras: p.prazoPagamentoHoras,
      tentativasDePagamento: p.tentativasDePagamento,
    }
  }

  c.bind(ObterPagamento, async (r) => new ObterPagamento(await r.make(repositorio)))
  c.bind(
    ObterPagamentoDoOrcamento,
    async (r) => new ObterPagamentoDoOrcamento(await r.make(repositorio))
  )
  c.bind(
    CancelarCobrancaPendente,
    async (r) => new CancelarCobrancaPendente(await r.make(repositorio))
  )
  c.bind(
    AbrirCobranca,
    async (r) =>
      new AbrirCobranca(
        await r.make(repositorio),
        await r.make(CaixaDeSaidaSql),
        await r.make(RelogioDoSistema),
        await parametrosDeCobranca()
      )
  )
  c.bind(
    GerarCobranca,
    async (r) =>
      new GerarCobranca(
        await r.make(repositorio),
        await r.make(GatewayComSimulacao),
        await r.make(CaixaDeSaidaSql),
        await r.make(UnidadeDeTrabalhoLucid),
        servicoDeNotificacao
      )
  )
  c.bind(
    GerarCobrancasPendentes,
    async (r) =>
      new GerarCobrancasPendentes(
        await r.make(repositorio),
        await r.make(GerarCobranca),
        await r.make(RelogioDoSistema)
      )
  )
  c.bind(
    ExpirarCobrancasVencidas,
    async (r) =>
      new ExpirarCobrancasVencidas(
        await r.make(repositorio),
        await r.make(CaixaDeSaidaSql),
        await r.make(UnidadeDeTrabalhoLucid),
        await r.make(RelogioDoSistema)
      )
  )
  c.bind(
    AplicarSituacaoDoPagamento,
    async (r) =>
      new AplicarSituacaoDoPagamento(
        await r.make(repositorio),
        await r.make(GatewayComSimulacao),
        await r.make(CaixaDeSaidaSql),
        await r.make(UnidadeDeTrabalhoLucid),
        await r.make(RelogioDoSistema),
        servicoDeNotificacao,
        await parametrosDeCobranca()
      )
  )
  c.bind(
    ProcessarNotificacaoDePagamento,
    async (r) =>
      new ProcessarNotificacaoDePagamento(
        await r.make(GatewayComSimulacao),
        await r.make(AplicarSituacaoDoPagamento)
      )
  )
  c.bind(
    EstornarPagamento,
    async (r) =>
      new EstornarPagamento(
        await r.make(repositorio),
        await r.make(GatewayComSimulacao),
        await r.make(CaixaDeSaidaSql),
        await r.make(UnidadeDeTrabalhoLucid),
        await r.make(RelogioDoSistema)
      )
  )
}
