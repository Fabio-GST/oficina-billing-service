import { Dinheiro } from '#shared/entities/objetos-de-valor/dinheiro'
import type { ItemDoOrcamento } from '../item-do-orcamento.js'

/**
 * Domain Service que calcula o total do orçamento somando os subtotais de
 * todos os itens (serviços + peças). Extraído do OS Service (Fase 3).
 */
export const CalculadoraOrcamento = {
  calcular(itens: ItemDoOrcamento[]): Dinheiro {
    return itens.reduce((total, item) => total.somar(item.subtotal), Dinheiro.zero())
  },
}
