import vine from '@vinejs/vine'

export const listarOrcamentosValidator = vine.compile(
  vine.object({
    status: vine
      .enum(['AGUARDANDO_APROVACAO', 'APROVADO', 'RECUSADO', 'EXPIRADO', 'CANCELADO'] as const)
      .optional(),
    ordemServicoId: vine.string().uuid().optional(),
  })
)

export const recusarOrcamentoValidator = vine.compile(
  vine.object({
    motivo: vine.string().trim().maxLength(500).nullable().optional(),
  })
)
