import { RaizAgregado } from '#shared/entities/raiz-agregado'
import { ErroDeValidacao, RegraDeNegocioViolada } from '#shared/entities/erros'
import type { Dinheiro } from '#shared/entities/objetos-de-valor/dinheiro'

export enum StatusPagamento {
  /** Aprovado o orçamento; a cobrança ainda não foi criada no Mercado Pago. */
  AGUARDANDO_COBRANCA = 'AGUARDANDO_COBRANCA',
  /** Link de pagamento enviado ao cliente. */
  AGUARDANDO_PAGAMENTO = 'AGUARDANDO_PAGAMENTO',
  CONFIRMADO = 'CONFIRMADO',
  RECUSADO = 'RECUSADO',
  EXPIRADO = 'EXPIRADO',
  CANCELADO = 'CANCELADO',
  ESTORNADO = 'ESTORNADO',
  ESTORNO_FALHOU = 'ESTORNO_FALHOU',
}

export interface Pagador {
  nome: string
  email: string | null
}

/** Pagamento recebido depois que a cobrança deixou de valer, devolvido ao cliente. */
export interface EstornoAutomatico {
  idExterno: string
  idEstorno: string
  em: string
}

/** Resultado de um pagamento aprovado informado pelo Mercado Pago. */
export type ResultadoDaConfirmacao = 'confirmado' | 'repetido' | 'tardio'

interface PropsPagamento {
  id?: string
  orcamentoId: string
  ordemServicoId: string
  sagaId: string
  valor: Dinheiro
  descricao: string
  pagador: Pagador
  status: StatusPagamento
  expiraEm: Date
  preferenciaId: string | null
  linkDePagamento: string | null
  idExterno: string | null
  tentativasRecusadas: string[]
  estornosAutomaticos: EstornoAutomatico[]
  confirmadoEm: Date | null
  notaFiscalNumero: string | null
  estornoIdExterno: string | null
  estornadoEm: Date | null
  motivo: string | null
  criadoEm: Date
}

const PENDENTES = new Set([
  StatusPagamento.AGUARDANDO_COBRANCA,
  StatusPagamento.AGUARDANDO_PAGAMENTO,
])

/**
 * Cobrança de um orçamento aprovado e o pagamento correspondente no Mercado
 * Pago (ADR 0011). Nasce ao aprovar o orçamento, recebe o link do checkout,
 * é confirmada pelo webhook e, como compensação da Saga, estornada.
 *
 * O cliente pode tentar pagar mais de uma vez no mesmo checkout: uma tentativa
 * recusada não encerra a cobrança até atingir o limite de tentativas.
 */
export class Pagamento extends RaizAgregado {
  private constructor(private readonly props: PropsPagamento) {
    super(props.id)
  }

  static abrir(entrada: {
    orcamentoId: string
    ordemServicoId: string
    sagaId: string
    valor: Dinheiro
    descricao: string
    pagador: Pagador
    agora: Date
    prazoEmHoras: number
  }): Pagamento {
    if (!entrada.descricao.trim()) throw new ErroDeValidacao('A cobrança precisa de descrição.')
    const pagamento = new Pagamento({
      orcamentoId: entrada.orcamentoId,
      ordemServicoId: entrada.ordemServicoId,
      sagaId: entrada.sagaId,
      valor: entrada.valor,
      descricao: entrada.descricao.trim(),
      pagador: entrada.pagador,
      status: StatusPagamento.AGUARDANDO_COBRANCA,
      expiraEm: new Date(entrada.agora.getTime() + entrada.prazoEmHoras * 60 * 60 * 1000),
      preferenciaId: null,
      linkDePagamento: null,
      idExterno: null,
      tentativasRecusadas: [],
      estornosAutomaticos: [],
      confirmadoEm: null,
      notaFiscalNumero: null,
      estornoIdExterno: null,
      estornadoEm: null,
      motivo: null,
      criadoEm: entrada.agora,
    })
    // Orçamento sem valor a cobrar: nada vai ao Mercado Pago.
    if (entrada.valor.centavos === 0) pagamento.quitar(null, entrada.agora)
    return pagamento
  }

  static reconstituir(props: PropsPagamento & { id: string }): Pagamento {
    return new Pagamento(props)
  }

  /** Cobrança criada no Mercado Pago: o link segue para o cliente. */
  registrarCobranca(cobranca: { preferenciaId: string; link: string }): boolean {
    if (this.props.status !== StatusPagamento.AGUARDANDO_COBRANCA) return false
    this.props.preferenciaId = cobranca.preferenciaId
    this.props.linkDePagamento = cobranca.link
    this.props.status = StatusPagamento.AGUARDANDO_PAGAMENTO
    return true
  }

  /**
   * Pagamento aprovado no Mercado Pago. `tardio` indica um pagamento que chegou
   * quando a cobrança já não valia (expirada, cancelada ou já paga por outro
   * pagamento): o dinheiro deve ser devolvido.
   */
  confirmar(entrada: { idExterno: string; valor: Dinheiro; agora: Date }): ResultadoDaConfirmacao {
    if (entrada.idExterno === this.props.idExterno) return 'repetido'
    if (this.props.estornosAutomaticos.some((e) => e.idExterno === entrada.idExterno)) {
      return 'repetido'
    }
    if (!this.pendente) return 'tardio'
    if (entrada.valor.centavos !== this.props.valor.centavos) {
      throw new RegraDeNegocioViolada(
        `Valor pago (${entrada.valor.centavos}) diferente do cobrado (${this.props.valor.centavos}).`
      )
    }
    this.quitar(entrada.idExterno, entrada.agora)
    return 'confirmado'
  }

  /** Registra a devolução de um pagamento tardio. */
  registrarEstornoAutomatico(idExterno: string, idEstorno: string, agora: Date): void {
    if (this.props.estornosAutomaticos.some((e) => e.idExterno === idExterno)) return
    this.props.estornosAutomaticos.push({ idExterno, idEstorno, em: agora.toISOString() })
  }

  /**
   * Uma tentativa de pagamento foi recusada. Devolve `true` quando ela esgota as
   * tentativas e a cobrança é encerrada como recusada.
   */
  registrarTentativaRecusada(idExterno: string, limite: number): boolean {
    if (!this.pendente) return false
    if (!this.props.tentativasRecusadas.includes(idExterno)) {
      this.props.tentativasRecusadas.push(idExterno)
    }
    if (this.props.tentativasRecusadas.length < limite) return false
    this.props.status = StatusPagamento.RECUSADO
    this.props.motivo = 'RECUSADO'
    return true
  }

  /** Prazo de pagamento vencido. */
  expirar(agora: Date): boolean {
    if (!this.pendente || agora.getTime() < this.props.expiraEm.getTime()) return false
    this.props.status = StatusPagamento.EXPIRADO
    this.props.motivo = 'EXPIRADO'
    return true
  }

  /** A cobrança ainda não paga deixa de valer (compensação da Saga). */
  cancelar(motivo: string): boolean {
    if (!this.pendente) return false
    this.props.status = StatusPagamento.CANCELADO
    this.props.motivo = motivo
    return true
  }

  /** Estorno integral concluído no Mercado Pago. */
  registrarEstorno(idEstorno: string, agora: Date): boolean {
    if (this.props.status === StatusPagamento.ESTORNADO) return false
    this.exigirConfirmado('estornado')
    this.props.status = StatusPagamento.ESTORNADO
    this.props.estornoIdExterno = idEstorno
    this.props.estornadoEm = agora
    return true
  }

  /** O Mercado Pago recusou o estorno: exige ação manual. */
  registrarFalhaNoEstorno(motivo: string): boolean {
    if (this.props.status === StatusPagamento.ESTORNO_FALHOU) return false
    this.exigirConfirmado('marcado com falha de estorno')
    this.props.status = StatusPagamento.ESTORNO_FALHOU
    this.props.motivo = motivo
    return true
  }

  get pendente(): boolean {
    return PENDENTES.has(this.props.status)
  }

  private quitar(idExterno: string | null, agora: Date): void {
    this.props.status = StatusPagamento.CONFIRMADO
    this.props.idExterno = idExterno
    this.props.confirmadoEm = agora
    // Emissão da Nota Fiscal (simulada) junto com a confirmação.
    const dia = agora.toISOString().slice(0, 10).replaceAll('-', '')
    this.props.notaFiscalNumero = `NF-${dia}-${this.id.slice(0, 8).toUpperCase()}`
  }

  private exigirConfirmado(acao: string): void {
    if (this.props.status !== StatusPagamento.CONFIRMADO) {
      throw new RegraDeNegocioViolada(
        `Só um pagamento confirmado pode ser ${acao} (status ${this.props.status}).`
      )
    }
  }

  get orcamentoId(): string {
    return this.props.orcamentoId
  }

  get ordemServicoId(): string {
    return this.props.ordemServicoId
  }

  get sagaId(): string {
    return this.props.sagaId
  }

  get valor(): Dinheiro {
    return this.props.valor
  }

  get descricao(): string {
    return this.props.descricao
  }

  get pagador(): Pagador {
    return this.props.pagador
  }

  get status(): StatusPagamento {
    return this.props.status
  }

  get expiraEm(): Date {
    return this.props.expiraEm
  }

  get preferenciaId(): string | null {
    return this.props.preferenciaId
  }

  get linkDePagamento(): string | null {
    return this.props.linkDePagamento
  }

  get idExterno(): string | null {
    return this.props.idExterno
  }

  get tentativasRecusadas(): string[] {
    return [...this.props.tentativasRecusadas]
  }

  get estornosAutomaticos(): EstornoAutomatico[] {
    return [...this.props.estornosAutomaticos]
  }

  get confirmadoEm(): Date | null {
    return this.props.confirmadoEm
  }

  get notaFiscalNumero(): string | null {
    return this.props.notaFiscalNumero
  }

  get estornoIdExterno(): string | null {
    return this.props.estornoIdExterno
  }

  get estornadoEm(): Date | null {
    return this.props.estornadoEm
  }

  get motivo(): string | null {
    return this.props.motivo
  }

  get criadoEm(): Date {
    return this.props.criadoEm
  }
}
