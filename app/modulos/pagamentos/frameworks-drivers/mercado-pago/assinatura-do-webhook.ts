import { createHmac, timingSafeEqual } from 'node:crypto'

export interface CabecalhosDoWebhook {
  /** `x-signature`: `ts=<segundos>,v1=<hmac hex>`. */
  assinatura: string | undefined
  /** `x-request-id`. */
  idDaRequisicao: string | undefined
  /** `data.id` da query string da notificação. */
  idDoRecurso: string | undefined
}

/**
 * Validação da assinatura das notificações do Mercado Pago, no mesmo algoritmo
 * do SDK oficial para Node (`WebhookSignatureValidator`): HMAC-SHA256, com a
 * chave secreta do webhook, sobre o texto
 * `id:<data.id>;request-id:<x-request-id>;ts:<ts>;` (pares sem valor são
 * omitidos), comparado em tempo constante com o `v1` do cabeçalho.
 *
 * Sem chave configurada, toda notificação é recusada.
 */
export class VerificadorDeWebhookMercadoPago {
  constructor(private readonly segredo: string | undefined) {}

  valido(cabecalhos: CabecalhosDoWebhook): boolean {
    if (!this.segredo || !cabecalhos.assinatura) return false

    const partes = new Map<string, string>()
    for (const parte of cabecalhos.assinatura.split(',')) {
      const igual = parte.indexOf('=')
      if (igual === -1) continue
      partes.set(parte.slice(0, igual).trim().toLowerCase(), parte.slice(igual + 1).trim())
    }
    const ts = partes.get('ts')
    const recebida = partes.get('v1')
    if (!ts || !/^\d+$/.test(ts) || !recebida) return false

    const esperada = createHmac('sha256', this.segredo)
      .update(VerificadorDeWebhookMercadoPago.manifesto(cabecalhos, ts))
      .digest('hex')
    const a = Buffer.from(esperada)
    const b = Buffer.from(recebida)
    return a.length === b.length && timingSafeEqual(a, b)
  }

  /** Texto assinado pelo Mercado Pago. */
  static manifesto(cabecalhos: CabecalhosDoWebhook, ts: string): string {
    const pares: string[] = []
    const id = cabecalhos.idDoRecurso?.trim()
    const requisicao = cabecalhos.idDaRequisicao?.trim()
    if (id) pares.push(`id:${id}`)
    if (requisicao) pares.push(`request-id:${requisicao}`)
    pares.push(`ts:${ts}`)
    return pares.join(';') + ';'
  }
}
