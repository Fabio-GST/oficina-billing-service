import type { ApplicationService } from '@adonisjs/core/types'
import { UnidadeDeTrabalhoLucid } from '#shared/frameworks-drivers/banco/unidade-de-trabalho-lucid'
import { CaixaDeSaidaSql } from '#shared/frameworks-drivers/banco/caixa-de-saida-sql'
import { RelogioDoSistema } from '#shared/frameworks-drivers/relogio-do-sistema'
import { parametrosDoBilling } from '#shared/frameworks-drivers/configuracao'
import { servicoDeNotificacao } from '#shared/frameworks-drivers/notificacao/fabrica'
import { registroDeFalhasLog } from '#shared/frameworks-drivers/falhas/registro-de-falhas-log'
import {
  AbrirCobranca,
  CancelarCobrancaPendente,
  GerarCobranca,
} from '#modulos/pagamentos/use-cases/cobranca'
import { ObterPagamentoDoOrcamento } from '#modulos/pagamentos/use-cases/consultas'
import { RepositorioDeOrcamentosSql } from '../interface-adapters/gateways/repositorio-de-orcamentos-sql.js'
import { PortalDeCobrancaAdapter } from '../interface-adapters/gateways/acl/portal-de-cobranca-adapter.js'
import { CancelarOrcamento, GerarOrcamento } from '../use-cases/comandos-da-saga.js'
import {
  AprovarOrcamento,
  ExpirarOrcamentosVencidos,
  RecusarOrcamento,
} from '../use-cases/decisao-do-cliente.js'
import { ListarOrcamentos, ObterOrcamento } from '../use-cases/consultas.js'

/** Composition root do módulo de orçamentos. */
export function registrarOrcamentos(app: ApplicationService) {
  const c = app.container
  const repositorio = RepositorioDeOrcamentosSql

  c.singleton(RepositorioDeOrcamentosSql, () => new RepositorioDeOrcamentosSql())
  c.bind(
    PortalDeCobrancaAdapter,
    async (r) =>
      new PortalDeCobrancaAdapter(
        await r.make(AbrirCobranca),
        await r.make(GerarCobranca),
        await r.make(CancelarCobrancaPendente),
        await r.make(ObterPagamentoDoOrcamento)
      )
  )

  c.bind(ListarOrcamentos, async (r) => new ListarOrcamentos(await r.make(repositorio)))
  c.bind(
    ObterOrcamento,
    async (r) =>
      new ObterOrcamento(await r.make(repositorio), await r.make(PortalDeCobrancaAdapter))
  )
  c.bind(GerarOrcamento, async (r) => {
    const { prazoAprovacaoHoras } = await parametrosDoBilling()
    return new GerarOrcamento(
      await r.make(repositorio),
      await r.make(CaixaDeSaidaSql),
      await r.make(UnidadeDeTrabalhoLucid),
      await r.make(RelogioDoSistema),
      servicoDeNotificacao,
      prazoAprovacaoHoras
    )
  })
  c.bind(
    CancelarOrcamento,
    async (r) =>
      new CancelarOrcamento(
        await r.make(repositorio),
        await r.make(PortalDeCobrancaAdapter),
        await r.make(CaixaDeSaidaSql),
        await r.make(UnidadeDeTrabalhoLucid),
        await r.make(RelogioDoSistema)
      )
  )
  c.bind(
    AprovarOrcamento,
    async (r) =>
      new AprovarOrcamento(
        await r.make(repositorio),
        await r.make(PortalDeCobrancaAdapter),
        await r.make(CaixaDeSaidaSql),
        await r.make(UnidadeDeTrabalhoLucid),
        await r.make(RelogioDoSistema),
        registroDeFalhasLog
      )
  )
  for (const CasoDeUso of [RecusarOrcamento, ExpirarOrcamentosVencidos]) {
    c.bind(
      CasoDeUso,
      async (r) =>
        new CasoDeUso(
          await r.make(repositorio),
          await r.make(CaixaDeSaidaSql),
          await r.make(UnidadeDeTrabalhoLucid),
          await r.make(RelogioDoSistema)
        ) as never
    )
  }
}
