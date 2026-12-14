import vine from '@vinejs/vine'

export const simularPagamentoValidator = vine.compile(
  vine.object({
    pagamentoId: vine.string().uuid(),
    situacao: vine.enum(['APROVADO', 'RECUSADO', 'PENDENTE'] as const),
    /** Padrão: o valor da cobrança. */
    valorCentavos: vine.number().withoutDecimals().min(0).optional(),
  })
)
