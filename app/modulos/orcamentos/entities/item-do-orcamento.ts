import { ErroDeValidacao } from '#shared/entities/erros'
import { Dinheiro } from '#shared/entities/objetos-de-valor/dinheiro'

export type TipoDeItem = 'SERVICO' | 'PECA'

export interface PropsItemDoOrcamento {
  tipo: TipoDeItem
  referenciaId: string
  descricao: string
  precoUnitario: Dinheiro
  quantidade: number
}

/**
 * Linha do orçamento: um serviço ou uma peça do diagnóstico, com o preço
 * vigente quando o diagnóstico foi concluído (o Billing não consulta o
 * catálogo: o preço chega no comando, ADR 0007).
 */
export class ItemDoOrcamento {
  private constructor(private readonly props: PropsItemDoOrcamento) {}

  static criar(props: PropsItemDoOrcamento): ItemDoOrcamento {
    if (props.tipo !== 'SERVICO' && props.tipo !== 'PECA') {
      throw new ErroDeValidacao(`Tipo de item inválido: ${props.tipo}.`)
    }
    if (!props.descricao?.trim()) {
      throw new ErroDeValidacao('Item do orçamento sem descrição.')
    }
    if (!Number.isInteger(props.quantidade) || props.quantidade < 1) {
      throw new ErroDeValidacao('A quantidade de cada item deve ser um inteiro positivo.')
    }
    return new ItemDoOrcamento({ ...props, descricao: props.descricao.trim() })
  }

  get tipo(): TipoDeItem {
    return this.props.tipo
  }

  get referenciaId(): string {
    return this.props.referenciaId
  }

  get descricao(): string {
    return this.props.descricao
  }

  get precoUnitario(): Dinheiro {
    return this.props.precoUnitario
  }

  get quantidade(): number {
    return this.props.quantidade
  }

  get subtotal(): Dinheiro {
    return this.props.precoUnitario.multiplicar(this.props.quantidade)
  }
}
