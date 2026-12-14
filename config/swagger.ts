import path from 'node:path'
import url from 'node:url'

/**
 * Configuração do adonis-autoswagger. Gera a especificação OpenAPI a partir das
 * rotas e dos comentários dos controllers, servida em `/billing/docs` (Swagger UI).
 */
const descricaoLinguagemUbiqua = `
**Billing Service** da oficina mecânica: orçamento, aprovação pelo cliente, cobrança e pagamento pelo **Mercado Pago**, estorno e nota fiscal.
É um dos três microsserviços do sistema (com o OS Service e o Execução Service) e participa da **Saga** da Ordem de Serviço.
Publicado pelo pipeline de CD: cada merge na **homolog** gera uma nova versão em homologação.
As URLs REST seguem convenção em inglês; o domínio e esta documentação usam a **Linguagem Ubíqua** em português.

## Agregados

| Termo | Descrição |
| --- | --- |
| **Orcamento** | Serviços e peças de uma revisão do diagnóstico, com preços e total. O cliente aprova ou recusa até o prazo |
| **Pagamento** | Cobrança do orçamento aprovado: link do Mercado Pago, confirmação, nota fiscal e estorno |

## Ciclos de vida

Orçamento: \`AGUARDANDO_APROVACAO\` → (\`APROVADO\` | \`RECUSADO\` | \`EXPIRADO\`); \`CANCELADO\` por compensação da Saga.

Pagamento: \`AGUARDANDO_COBRANCA\` → \`AGUARDANDO_PAGAMENTO\` → \`CONFIRMADO\` → \`ESTORNADO\` (compensação); ou \`RECUSADO\` (tentativas esgotadas), \`EXPIRADO\` (prazo de pagamento) e \`CANCELADO\` (orçamento cancelado). \`ESTORNO_FALHOU\` exige ação manual.

## Mensagens (assíncrono, SNS + SQS)

| Recebe (comando) | Efeito | Responde (evento) |
| --- | --- | --- |
| \`GerarOrcamento\` | Calcula o orçamento da revisão do diagnóstico | \`OrcamentoGerado\` |
| \`CancelarOrcamento\` | Invalida o orçamento e a cobrança não paga (compensação) | \`OrcamentoCancelado\` |
| \`EstornarPagamento\` | Estorno integral no Mercado Pago (compensação) | \`PagamentoEstornado\` ou \`EstornoFalhou\` |

A decisão do cliente (nesta API) publica \`OrcamentoAprovado\` ou \`OrcamentoRecusado\`; a cobrança, \`CobrancaGerada\`; o webhook do Mercado Pago, \`PagamentoConfirmado\` ou \`PagamentoRecusado\`; os prazos vencidos, \`OrcamentoExpirado\` e \`PagamentoRecusado\` (\`EXPIRADO\`).

## Autenticação

- Rotas da oficina: **JWT Bearer** com papel \`admin\`, emitido pelo OS Service.
- Portal do cliente (\`/billing/me/...\`): JWT com papel \`cliente\`, emitido pela Function de autenticação por CPF.
- Webhook do Mercado Pago: sem JWT; autenticado pela assinatura \`x-signature\`.

## Códigos de erro

| Código | Significado |
| --- | --- |
| \`RECURSO_NAO_ENCONTRADO\` | Entidade inexistente (ou de outro cliente) |
| \`VALIDACAO\` | Dados de entrada inválidos |
| \`REGRA_DE_NEGOCIO_VIOLADA\` | Transição não permitida (já decidido, fora do prazo) |
| \`CONFLITO_DE_RECURSO\` | Alteração concorrente do mesmo recurso |
`.trim()

export default {
  path: path.dirname(url.fileURLToPath(import.meta.url)) + '/../',
  title: 'Billing Service - Oficina Mecânica',
  version: '1.1.0',
  description: descricaoLinguagemUbiqua,
  tagIndex: 2,
  snakeCase: true,
  ignore: ['/billing/swagger', '/billing/docs', '/billing', '/health', '/health/ready'],
  preferredPutPatch: 'PUT',
  common: {
    parameters: {},
    headers: {},
  },
  securitySchemes: {
    BearerAuth: {
      type: 'http',
      scheme: 'bearer',
      bearerFormat: 'JWT',
    },
  },
  authMiddlewares: ['auth'],
  defaultSecurityScheme: 'BearerAuth',
  persistAuthorization: true,
}
