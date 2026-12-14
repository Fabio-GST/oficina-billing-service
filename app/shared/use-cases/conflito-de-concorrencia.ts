import { ErroDeDominio } from '#shared/entities/erros'

/**
 * Uma gravação não pôde ser feita porque outro processo alterou o mesmo
 * registro entre a leitura e a escrita (controle otimista por `versao`), ou
 * porque o registro já existe (chave única). A operação inteira foi desfeita.
 */
export class ConflitoDeConcorrencia extends ErroDeDominio {
  readonly codigo = 'CONFLITO_DE_RECURSO'

  constructor() {
    super('O registro foi alterado por outra operação. Tente novamente.')
  }
}
