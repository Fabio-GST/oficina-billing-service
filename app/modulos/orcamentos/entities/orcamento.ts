import { RaizAgregado } from '#shared/entities/raiz-agregado'
import { ErroDeValidacao, RegraDeNegocioViolada } from '#shared/entities/erros'
import type { Dinheiro } from '#shared/entities/objetos-de-valor/dinheiro'
import { ItemDoOrcamento } from './item-do-orcamento.js'
import { CalculadoraOrcamento } from './servicos/calculadora-orcamento.js'

export enum StatusOrcamento {
  AGUARDANDO_APROVACAO = 'AGUARDANDO_APROVACAO',
  APROVADO = 'APROVADO',
  RECUSADO = 'RECUSADO',
  EXPIRADO = 'EXPIRADO',
  CANCELADO = 'CANCELADO',
}

export interface ClienteDoOrcamento {
  id: string
  nome: string
  email: string | null
}

interface PropsOrcamento {
  id?: string
  ordemServicoId: string
  sagaId: string
  revisao: number
  cliente: ClienteDoOrcamento
  itens: ItemDoOrcamento[]
  status: StatusOrcamento
  geradoEm: Date
  expiraEm: Date
  decididoEm: Date | null
  motivo: string | null
}

/**
 * Orçamento de uma revisão do diagnóstico de uma Ordem de Serviço. O cliente o
 * aprova (o que abre a cobrança) ou recusa até o prazo; vencido, expira. A
 * Saga o cancela como compensação.
 *
 * Os métodos de transição devolvem `false` quando o orçamento já estava no
 * estado pedido: comandos e chamadas repetidos não falham nem duplicam efeito.
 */
export class Orcamento extends RaizAgregado {
  private constructor(private readonly props: PropsOrcamento) {
    super(props.id)
  }

  static gerar(entrada: {
    ordemServicoId: string
    sagaId: string
    revisao: number
    cliente: ClienteDoOrcamento
    itens: ItemDoOrcamento[]
    agora: Date
    prazoEmHoras: number
  }): Orcamento {
    if (!Number.isInteger(entrada.revisao) || entrada.revisao < 1) {
      throw new ErroDeValidacao('A revisão do orçamento deve ser um inteiro positivo.')
    }
    if (entrada.itens.length === 0) {
      throw new ErroDeValidacao('O orçamento precisa de ao menos um item.')
    }
    if (!entrada.cliente.nome?.trim()) {
      throw new ErroDeValidacao('O orçamento precisa do nome do cliente.')
    }
    return new Orcamento({
      ordemServicoId: entrada.ordemServicoId,
      sagaId: entrada.sagaId,
      revisao: entrada.revisao,
      cliente: entrada.cliente,
      itens: entrada.itens,
      status: StatusOrcamento.AGUARDANDO_APROVACAO,
      geradoEm: entrada.agora,
      expiraEm: new Date(entrada.agora.getTime() + entrada.prazoEmHoras * 60 * 60 * 1000),
      decididoEm: null,
      motivo: null,
    })
  }

  static reconstituir(props: PropsOrcamento & { id: string }): Orcamento {
    return new Orcamento(props)
  }

  /** O cliente aprova. Só dentro do prazo e enquanto aguarda decisão. */
  aprovar(agora: Date): boolean {
    if (this.props.status === StatusOrcamento.APROVADO) return false
    this.exigirAguardandoDecisao(agora)
    this.decidir(StatusOrcamento.APROVADO, agora, null)
    return true
  }

  /** O cliente recusa, com motivo opcional. */
  recusar(agora: Date, motivo?: string | null): boolean {
    if (this.props.status === StatusOrcamento.RECUSADO) return false
    this.exigirAguardandoDecisao(agora)
    this.decidir(StatusOrcamento.RECUSADO, agora, motivo?.trim() || null)
    return true
  }

  /** Prazo de aprovação vencido sem decisão. */
  expirar(agora: Date): boolean {
    if (this.props.status !== StatusOrcamento.AGUARDANDO_APROVACAO || !this.venceuEm(agora)) {
      return false
    }
    this.decidir(StatusOrcamento.EXPIRADO, agora, null)
    return true
  }

  /**
   * Compensação da Saga. Invalida um orçamento aguardando decisão ou aprovado;
   * um orçamento já encerrado (recusado ou expirado) permanece como está.
   */
  cancelar(agora: Date, motivo: string): boolean {
    if (
      this.props.status !== StatusOrcamento.AGUARDANDO_APROVACAO &&
      this.props.status !== StatusOrcamento.APROVADO
    ) {
      return false
    }
    this.decidir(StatusOrcamento.CANCELADO, agora, motivo)
    return true
  }

  pertenceA(clienteId: string): boolean {
    return this.props.cliente.id === clienteId
  }

  venceuEm(agora: Date): boolean {
    return agora.getTime() >= this.props.expiraEm.getTime()
  }

  private exigirAguardandoDecisao(agora: Date): void {
    if (this.props.status !== StatusOrcamento.AGUARDANDO_APROVACAO) {
      throw new RegraDeNegocioViolada(
        `O orçamento não aguarda decisão do cliente (status ${this.props.status}).`
      )
    }
    if (this.venceuEm(agora)) {
      throw new RegraDeNegocioViolada('O prazo para decidir sobre o orçamento terminou.')
    }
  }

  private decidir(status: StatusOrcamento, agora: Date, motivo: string | null): void {
    this.props.status = status
    this.props.decididoEm = agora
    this.props.motivo = motivo
  }

  get ordemServicoId(): string {
    return this.props.ordemServicoId
  }

  get sagaId(): string {
    return this.props.sagaId
  }

  get revisao(): number {
    return this.props.revisao
  }

  get cliente(): ClienteDoOrcamento {
    return this.props.cliente
  }

  get itens(): ItemDoOrcamento[] {
    return [...this.props.itens]
  }

  get total(): Dinheiro {
    return CalculadoraOrcamento.calcular(this.props.itens)
  }

  get status(): StatusOrcamento {
    return this.props.status
  }

  get geradoEm(): Date {
    return this.props.geradoEm
  }

  get expiraEm(): Date {
    return this.props.expiraEm
  }

  get decididoEm(): Date | null {
    return this.props.decididoEm
  }

  get motivo(): string | null {
    return this.props.motivo
  }
}
