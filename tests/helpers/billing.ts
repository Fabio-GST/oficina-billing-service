import { randomUUID } from 'node:crypto'
import type { Group } from '@japa/runner/core'
import type { ApiClient } from '@japa/api-client'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import { servicoJwt } from '#shared/frameworks-drivers/jwt/servico-jwt'
import { PublicadorEmMemoria } from '#shared/frameworks-drivers/mensageria/publicador-em-memoria'
import { RelogioDoSistema } from '#shared/frameworks-drivers/relogio-do-sistema'
import { PublicarPendentes } from '#shared/use-cases/publicar-pendentes'
import { ProcessadorDeMensagens } from '#shared/use-cases/processador-de-mensagens'
import type { ItemDeContrato, Mensagem } from '#shared/use-cases/mensagem'
import { GatewaySimulado } from '#modulos/pagamentos/frameworks-drivers/mercado-pago/gateway-simulado'

/** Relógio controlado pelos testes de prazo. */
export class RelogioDeTeste extends RelogioDoSistema {
  private atual = new Date('2026-12-14T12:00:00.000Z')

  agora(): Date {
    return new Date(this.atual)
  }

  avancarHoras(horas: number): void {
    this.atual = new Date(this.atual.getTime() + horas * 60 * 60 * 1000)
  }
}

export const relogio = new RelogioDeTeste()

/**
 * Isola os testes de um grupo: cada teste roda numa transação global desfeita
 * ao final (as migrations já rodaram na suíte), com o relógio fixo, o
 * publicador vazio e o gateway simulado sem histórico.
 */
export function prepararBanco(group: Group) {
  group.each.setup(() => testUtils.db().withGlobalTransaction())
  group.each.setup(async () => {
    const novo = new RelogioDeTeste()
    Object.assign(relogio, novo)
    app.container.swap(RelogioDoSistema, () => relogio)
    ;(await app.container.make(PublicadorEmMemoria)).limpar()
    const gateway = await app.container.make(GatewaySimulado)
    gateway.cobrancas.length = 0
    gateway.estornos.length = 0
    gateway.proximaFalha = null
    return () => app.container.restore(RelogioDoSistema)
  })
}

/** Header `Authorization` com JWT de administrador (emitido pelo OS Service). */
export function comoAdmin() {
  const token = servicoJwt.emitir({ sub: randomUUID(), papel: 'admin', nome: 'Admin de Teste' })
  return <R extends ReturnType<ApiClient['get']>>(req: R) =>
    req.header('Authorization', `Bearer ${token}`)
}

/** Header `Authorization` com JWT de cliente (emitido pela Function de CPF). */
export function comoCliente(clienteId: string) {
  const token = servicoJwt.emitir({ sub: clienteId, papel: 'cliente', cpf: '11144477735' })
  return <R extends ReturnType<ApiClient['get']>>(req: R) =>
    req.header('Authorization', `Bearer ${token}`)
}

/** Esvazia a caixa de saída e devolve tudo o que o serviço publicou, na ordem. */
export async function mensagensPublicadas(): Promise<Mensagem[]> {
  const publicarPendentes = await app.container.make(PublicarPendentes)
  while ((await publicarPendentes.executar()) > 0) {
    // repete até não restar pendente
  }
  const publicador = await app.container.make(PublicadorEmMemoria)
  return [...publicador.publicadas]
}

export async function tiposPublicados(): Promise<string[]> {
  return (await mensagensPublicadas()).map((m) => m.tipo)
}

/** Última mensagem publicada do tipo dado. */
export async function publicada<D = Record<string, any>>(tipo: string): Promise<Mensagem<D>> {
  const mensagem = (await mensagensPublicadas()).filter((m) => m.tipo === tipo).at(-1)
  if (!mensagem) throw new Error(`Nenhuma mensagem ${tipo} publicada.`)
  return mensagem as Mensagem<D>
}

/** Monta um comando da Saga como o OS Service o enviaria. */
export function comando(
  tipo: string,
  ordemServicoId: string,
  dados: Record<string, unknown> = {},
  sagaId: string = randomUUID()
): Mensagem {
  return {
    id: randomUUID(),
    tipo,
    versao: 1,
    origem: 'os',
    sagaId,
    ordemServicoId,
    ocorridoEm: new Date().toISOString(),
    dados,
  }
}

/** Entrega uma mensagem ao serviço, como faz o consumidor da fila. */
export async function receber(mensagem: Mensagem) {
  const processador = await app.container.make(ProcessadorDeMensagens)
  return processador.processar(mensagem)
}

export const ITENS: ItemDeContrato[] = [
  {
    tipo: 'SERVICO',
    referenciaId: randomUUID(),
    descricao: 'Troca de pastilhas',
    precoUnitarioCentavos: 18000,
    quantidade: 1,
  },
  {
    tipo: 'PECA',
    referenciaId: randomUUID(),
    descricao: 'Pastilha de freio',
    precoUnitarioCentavos: 12990,
    quantidade: 2,
  },
]
/** 180,00 + 2 × 129,90 */
export const TOTAL_CENTAVOS = 43980

export interface OrcamentoGerado {
  orcamentoId: string
  ordemServicoId: string
  sagaId: string
  clienteId: string
}

/** Envia `GerarOrcamento` e devolve os identificadores do orçamento criado. */
export async function gerarOrcamento(
  opcoes: { clienteId?: string; itens?: ItemDeContrato[]; revisao?: number } = {}
): Promise<OrcamentoGerado> {
  const ordemServicoId = randomUUID()
  const clienteId = opcoes.clienteId ?? randomUUID()
  const mensagem = comando('GerarOrcamento', ordemServicoId, {
    revisao: opcoes.revisao ?? 1,
    cliente: { id: clienteId, nome: 'Maria Silva', email: 'maria@cliente.test' },
    itens: opcoes.itens ?? ITENS,
  })
  await receber(mensagem)
  const gerado = await publicada<{ orcamentoId: string }>('OrcamentoGerado')
  return {
    orcamentoId: gerado.dados.orcamentoId,
    ordemServicoId,
    sagaId: mensagem.sagaId,
    clienteId,
  }
}
