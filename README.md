# Billing Service — Oficina Mecânica

Microsserviço de **orçamento, aprovação, cobrança e pagamento (Mercado Pago)** da oficina mecânica
(FIAP Pós Tech SOAT — Tech Challenge Fase 4). É um dos três serviços do sistema:

| Serviço | Responsabilidade | Banco |
| --- | --- | --- |
| OS Service (`oficina-api`) | Clientes, veículos, Ordem de Serviço e **orquestrador da Saga** | MySQL (RDS) |
| **Billing Service** (este) | Orçamento, decisão do cliente, cobrança, pagamento, estorno e nota fiscal | **PostgreSQL (RDS)** |
| Execução Service (`oficina-execucao-service`) | Serviços, peças/estoque, diagnóstico e fila de execução | DynamoDB |

Cada serviço tem repositório, banco, pipeline e deploy próprios. Nenhum lê o banco do outro: a
conversa entre eles é por **mensagens** (SNS + SQS). As decisões de arquitetura estão nos ADRs
0007 a 0012 e os contratos das mensagens em `docs/contratos`, ambos no repositório `oficina-api`.

## O que o serviço faz

```mermaid
flowchart LR
  subgraph OS["OS Service (orquestrador)"]
    saga[Saga da OS]
  end
  topico[(SNS oficina-eventos-amb)]
  fila[(SQS oficina-billing-amb)]
  dlq[(DLQ)]
  subgraph BILL["Billing Service"]
    consumidor[Consumidor idempotente]
    dominio[Orçamentos · Pagamentos]
    saida[Caixa de saída]
    api[API REST /billing]
    webhook[Webhook /billing/webhooks/mercado-pago]
  end
  banco[(PostgreSQL oficina-billing-amb)]
  mp([Mercado Pago])
  cliente([Cliente / admin])

  saga -- comandos --> topico
  topico -- filtro por tipo --> fila
  fila --> consumidor --> dominio
  fila -. 5 tentativas .-> dlq
  cliente -- JWT --> api --> dominio
  dominio -- preferência / consulta / estorno --> mp
  mp -- notificação assinada --> webhook --> dominio
  dominio <--> banco
  dominio --> saida --> topico
  topico -- eventos --> saga
```

1. Com o diagnóstico concluído, o orquestrador envia `GerarOrcamento` com os itens (preços em
   centavos). O serviço calcula o total, define o prazo de decisão (padrão 7 dias), avisa o cliente
   e responde `OrcamentoGerado`.
2. O cliente (pelo portal, com o JWT emitido pela autenticação por CPF) ou o atendente aprova ou
   recusa. Na aprovação o serviço publica `OrcamentoAprovado`, abre o pagamento e cria a
   **preferência de checkout no Mercado Pago**; o link segue em `CobrancaGerada` e na resposta da
   API. O pagamento acontece **antes** da execução (ADR 0011).
3. O Mercado Pago notifica o webhook. O serviço **verifica a assinatura** (`x-signature`, HMAC-SHA256),
   **consulta o pagamento na API do Mercado Pago** (a notificação nunca é tomada como verdade),
   confirma, emite o número da nota fiscal e publica `PagamentoConfirmado`.
4. Sem pagamento dentro do prazo (padrão 24 h) ou com 3 tentativas recusadas, publica
   `PagamentoRecusado`, o que leva o orquestrador a compensar.

### Participação na Saga

| Recebe (comando) | Efeito | Publica (evento) |
| --- | --- | --- |
| `GerarOrcamento` | Cria o orçamento da revisão (idempotente por OS + revisão) | `OrcamentoGerado` |
| — (cliente/admin) | Aprova ou recusa dentro do prazo | `OrcamentoAprovado` + `CobrancaGerada`, ou `OrcamentoRecusado` |
| — (prazo) | Orçamento sem decisão expira | `OrcamentoExpirado` |
| — (Mercado Pago) | Pagamento aprovado, recusado ou vencido | `PagamentoConfirmado` ou `PagamentoRecusado` |
| `CancelarOrcamento` | **Compensação:** invalida o orçamento e a cobrança ainda não paga | `OrcamentoCancelado` |
| `EstornarPagamento` | **Compensação:** devolve o pagamento no Mercado Pago (ou cancela a cobrança não paga) | `PagamentoEstornado` ou `EstornoFalhou` |

Garantias que sustentam a Saga (ADR 0010):

- **Caixa de saída (outbox):** a mensagem é gravada na **mesma transação** do PostgreSQL que altera
  o orçamento ou o pagamento, e publicada depois por um laço em segundo plano.
- **Consumidor idempotente:** o `id` de cada mensagem processada é gravado na mesma transação do
  efeito; a reentrega da fila é descartada.
- **Comandos idempotentes também por negócio:** repetir `GerarOrcamento` devolve o mesmo orçamento;
  as compensações respondem mesmo quando não há o que desfazer, para o orquestrador nunca esperar.
- **Chamadas ao Mercado Pago fora da transação e com chave de idempotência** (`X-Idempotency-Key`):
  a preferência e o estorno não se duplicam em retentativas. Falha transitória (rede, 5xx, 429)
  devolve a mensagem para a fila; recusa definitiva (4xx) vira `EstornoFalhou`, para ação manual.
- **Controle otimista de concorrência:** cada linha tem `versao`; webhook e prazo atuando juntos no
  mesmo pagamento não se sobrescrevem.
- **Pagamento que chega tarde** (depois de expirado ou cancelado) é **estornado automaticamente**,
  sem afetar a Saga, que já seguiu adiante.
- **DLQ:** depois de 5 tentativas a mensagem vai para a fila morta, com alarme no CloudWatch.

## Arquitetura do código

AdonisJS 6 + TypeScript, **Clean Architecture** por módulo, com a regra de dependência verificada
por lint (`eslint-plugin-boundaries`) e por teste (`tests/unit/arquitetura`).

```
app/
  modulos/
    orcamentos/    orçamento, itens, calculadora, decisão do cliente e prazo
    pagamentos/    pagamento, cobrança, confirmação, estorno, Mercado Pago
      entities/            agregados e regras de negócio
      use-cases/           casos de uso e portas (repositório, gateway de pagamentos)
      interface-adapters/  controllers, repositórios SQL, ACL, manipuladores de mensagem, webhook
      frameworks-drivers/  composition root (fabrica.ts), cliente Mercado Pago, validadores
  shared/
    use-cases/           portas: caixa de saída, processador de mensagens, unidade de trabalho
    frameworks-drivers/  Lucid/PostgreSQL (transação, outbox), SNS, SQS, New Relic, JWT
database/migrations/     orcamentos, pagamentos, mensagens_de_saida, mensagens_processadas
providers/               ligação da persistência, da mensageria, dos módulos e dos laços de prazo
```

Os módulos só se falam por **adaptador anticorrupção**: Orçamentos abre e cancela cobranças por
`PortalDeCobranca` (`orcamentos/interface-adapters/gateways/acl`), sem conhecer o Mercado Pago.

### Modelo de dados (PostgreSQL)

| Tabela | Conteúdo | Restrições |
| --- | --- | --- |
| `orcamentos` | OS, Saga, revisão, cliente, itens (`jsonb`), total em centavos, status, prazo | único (`ordem_servico_id`, `revisao`) |
| `pagamentos` | Orçamento, valor, status, prazo, preferência e link, id no Mercado Pago, tentativas recusadas, nota fiscal, estorno | único (`orcamento_id`) |
| `mensagens_de_saida` | Caixa de saída, em ordem (`sequencia`) | publicadas removidas após 14 dias |
| `mensagens_processadas` | Ids já consumidos (idempotência) | removidos após 14 dias |

Valores sempre em **centavos inteiros** (`bigint`); a conexão com o RDS exige TLS e valida o
certificado (bundle de CAs do RDS embutido na imagem).

### Pagamento: estados

```mermaid
stateDiagram-v2
  [*] --> AGUARDANDO_COBRANCA: orçamento aprovado
  AGUARDANDO_COBRANCA --> AGUARDANDO_PAGAMENTO: preferência criada
  AGUARDANDO_COBRANCA --> CONFIRMADO: total zero (isento)
  AGUARDANDO_PAGAMENTO --> CONFIRMADO: approved
  AGUARDANDO_PAGAMENTO --> RECUSADO: 3 tentativas recusadas
  AGUARDANDO_PAGAMENTO --> EXPIRADO: prazo
  AGUARDANDO_PAGAMENTO --> CANCELADO: compensação
  CONFIRMADO --> ESTORNADO: EstornarPagamento
  CONFIRMADO --> ESTORNO_FALHOU: Mercado Pago recusa o estorno
```

## Mercado Pago

| Operação | Chamada |
| --- | --- |
| Criar a cobrança | `POST /checkout/preferences` com `external_reference` = id do pagamento, `notification_url` = `<URL_PUBLICA>/billing/webhooks/mercado-pago` e validade (`expiration_date_to`); o link é o `init_point` |
| Confirmar | Webhook → `GET /v1/payments/{id}` (status, valor e `external_reference`) |
| Estornar | `POST /v1/payments/{id}/refunds` (integral), com `X-Idempotency-Key` |

A assinatura do webhook segue a documentação do Mercado Pago: texto
`id:<data.id>;request-id:<x-request-id>;ts:<ts>;` assinado com HMAC-SHA256 e a chave secreta do
painel de webhooks (`MERCADO_PAGO_WEBHOOK_SEGREDO`), comparado em tempo constante.

Sem `MERCADO_PAGO_ACCESS_TOKEN` o serviço usa um **gateway simulado**: o link aponta para
`/billing/payments/:id/checkout` e o pagamento é confirmado por
`POST /billing/webhooks/mercado-pago/simulation` (header `x-simulacao-segredo`). A rota de simulação
só existe quando `SIMULACAO_DE_PAGAMENTO_SEGREDO` está definido (homologação); o CD impede que ele
exista em produção.

## API

Rotas sob `/billing` (é assim que o Ingress do ambiente encaminha para este serviço). Documentação
interativa em `/billing/docs` (OpenAPI em `/billing/swagger`).

| Rota | Quem | Descrição |
| --- | --- | --- |
| `GET /billing/me/budgets` · `GET /billing/me/budgets/:id` | Cliente | Orçamentos do próprio cliente, com a cobrança |
| `POST /billing/me/budgets/:id/approval` · `/refusal` | Cliente | Aprova (devolve o link de pagamento) ou recusa |
| `GET /billing/budgets?status=&ordemServicoId=` | Admin | Lista orçamentos |
| `GET /billing/budgets/:id` · `POST …/approval` · `…/refusal` | Admin | Detalha e registra a decisão no balcão |
| `GET /billing/payments/:id` | Admin | Pagamento, nota fiscal e estorno |
| `POST /billing/webhooks/mercado-pago` | Mercado Pago | Notificação assinada |
| `GET /billing/payments/:id/checkout` | Público | Checkout do gateway simulado |
| `GET /health` · `GET /health/ready` | Probes | Liveness e readiness (`select 1` no banco) |

O JWT é emitido pelo OS Service (admin) ou pela Function de autenticação por CPF (cliente), com o
mesmo `JWT_SECRET`.

## Rodando localmente

Requer Node.js 24 e um PostgreSQL (ou use `DB_CONNECTION=sqlite` para um banco em memória):

```bash
npm ci
cp .env.example .env      # preencha APP_KEY (node ace generate:key), JWT_SECRET e o banco
node ace migration:run
npm run dev               # http://localhost:3335/billing/docs
```

| Variável | Para quê |
| --- | --- |
| `DB_CONNECTION` · `DB_HOST` · `DB_PORT` · `DB_USER` · `DB_PASSWORD` · `DB_DATABASE` | PostgreSQL (`pg`) ou `sqlite` em memória |
| `DB_SSL_CA` | Caminho do bundle de CAs; definido, a conexão usa TLS validado |
| `MENSAGERIA_DRIVER` · `SNS_TOPICO_ARN` · `SQS_FILA_URL` | `memoria` (padrão) ou `aws` |
| `SQS_DLQ_URL` | DLQ do serviço, medida para a telemetria (opcional) |
| `URL_PUBLICA` | Endereço HTTPS público do serviço (webhook e links) |
| `MERCADO_PAGO_ACCESS_TOKEN` | Credencial do Mercado Pago; vazio usa o gateway simulado |
| `MERCADO_PAGO_WEBHOOK_SEGREDO` | Chave secreta da assinatura dos webhooks |
| `SIMULACAO_DE_PAGAMENTO_SEGREDO` | Habilita a rota de simulação (só homologação) |
| `PRAZO_APROVACAO_HORAS` · `PRAZO_PAGAMENTO_HORAS` · `TENTATIVAS_DE_PAGAMENTO` | 168, 24 e 3 por padrão |
| `JWT_SECRET` | Mesmo segredo do OS Service |
| `NEW_RELIC_LICENSE_KEY` | Opcional; vazio desliga o agente |

## Testes e qualidade

```bash
npm run lint            # ESLint + fronteiras de camadas
npm run typecheck
npm run test:ci         # unit + integration + functional
npm run coverage:sonar  # cobertura (lcov) medida sobre o build; falha abaixo de 90%
```

Os testes de integração e HTTP usam **SQLite em memória** com as mesmas migrations, cada teste numa
transação desfeita ao final, e um relógio controlado para os prazos.

- **Unitários:** orçamento, itens e calculadora; pagamento e todas as transições; cliente do
  Mercado Pago (corpo da preferência, consulta, estorno, classificação de falhas) com `fetch` falso;
  assinatura do webhook; gateway simulado; consumidor idempotente e envelope das mensagens.
- **Integração:** caixa de saída e registro de processadas em SQL, repositórios com concorrência
  otimista, e os comandos da Saga entregues como a fila entregaria: caminho feliz, retentativa da
  cobrança, pagamento tardio, recusas, prazos e as duas compensações.
- **Funcionais:** portal do cliente, rotas da oficina, webhook assinado e simulação.
- **Contrato:** toda mensagem publicada nos testes é validada contra o JSON Schema compartilhado
  (`tests/contratos/mensagens.schema.json`, cópia do contrato do `oficina-api`).

A análise estática e o Quality Gate rodam no **SonarCloud** a cada PR (`.github/workflows/ci.yml`).

### Evidência de cobertura

Medida em 14/12/2026 com `npm run coverage:sonar` sobre o build compilado (122 testes):

| Métrica | Cobertura |
| --- | --- |
| Linhas | **98,44%** |
| Instruções | 98,44% |
| Funções | 96,88% |
| Ramos | 95,74% |

O CI repete essa medição a cada PR e push. Ele falha se a cobertura de linhas ficar abaixo de
90%, publica o `lcov.info` como artefato (`cobertura-lcov`) e o envia ao SonarCloud, onde o
Quality Gate também precisa passar. O requisito da Fase 4 é de 80%.

## Infraestrutura e deploy

| Pasta | Conteúdo |
| --- | --- |
| `terraform/` | RDS PostgreSQL 16 (TLS obrigatório) com segredo no Secrets Manager, fila SQS + DLQ, assinatura no tópico SNS com filtro por `tipo`, alarme da DLQ e parâmetros no SSM. Um state por ambiente. |
| `k8s/` | Kustomize (`base` + overlays `hml`/`prod`): Deployment com **initContainer de migrations**, Service `ClusterIP`, Ingress `/billing`, HPA e ConfigMap. |
| `.github/workflows/ci.yml` | Lint, typecheck, testes, cobertura, SonarCloud, build da imagem, validação de manifestos e Terraform. |
| `.github/workflows/cd.yml` | `homolog` → hml, `main` → prod: imagem no GHCR, `terraform apply`, Secret com as credenciais do banco, deploy no EKS e smoke test. |

O serviço depende do repositório `oficina-infra-k8s` (VPC, cluster EKS, namespaces, Traefik por
namespace, API Gateway, tópico SNS e parâmetros no SSM). No AWS Academy Learner Lab não há IAM
próprio: o pipeline usa as credenciais temporárias da sessão e os pods usam a role do nó para SQS e
SNS.

### Configuração do repositório no GitHub

| Onde | Nome | Valor |
| --- | --- | --- |
| Secrets (environments `hml` e `prod`) | `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_SESSION_TOKEN` | Credenciais da sessão do Learner Lab (renovar a cada sessão) |
| Secrets (environments) | `APP_KEY`, `JWT_SECRET` | `JWT_SECRET` igual ao do OS Service |
| Secrets (environments) | `MERCADO_PAGO_ACCESS_TOKEN`, `MERCADO_PAGO_WEBHOOK_SEGREDO` | Credencial (de teste em hml) e chave dos webhooks |
| Secret (só `hml`) | `SIMULACAO_DE_PAGAMENTO_SEGREDO` | Habilita a simulação de pagamento |
| Secrets (environments) | `NEW_RELIC_LICENSE_KEY` | Opcional |
| Secret do repositório | `SONAR_TOKEN` | Token do SonarCloud |
| Variables | `SONAR_ORGANIZATION`, `SONAR_PROJECT_KEY` | Organização e chave do projeto no SonarCloud |
| Variables | `TF_STATE_BUCKET`, `TF_LOCK_TABLE` | Bucket e tabela de lock do state |
| Variable (opcional) | `URL_PUBLICA` | Sobrepõe a URL do API Gateway usada no webhook |

Branches `main` e `homolog` protegidas: merge só por Pull Request, com os checks do CI aprovados.

## Observabilidade

Mesma stack da Fase 3 (New Relic): logs JSON com `x-request-id`, APM e o agente carregado por
`NODE_OPTIONS`. O contexto do trace viaja como atributo das mensagens no SNS/SQS e é retomado no
consumidor, então uma Saga aparece como um único trace distribuído entre os três serviços. Falhas ao
criar cobrança ou estornar são registradas em log com o id do pagamento.

A cada minuto, o laço `filas` mede a fila do serviço e a sua DLQ (`GetQueueAttributes`) e registra
o evento `FilaDeMensagens { servico: 'billing', fila, visiveis, emProcessamento }`. O dashboard e
os alertas de **mensagens na DLQ** e **fila acumulando** ficam no repositório `oficina-api`
([`docs/observabilidade`](https://github.com/Fabio-GST/oficina-api/tree/homolog/docs/observabilidade)).
A URL da DLQ chega pelo ConfigMap `oficina-infra` (`SQS_DLQ_URL`, lida do SSM pelo CD); a DLQ
também tem um alarme do CloudWatch criado pelo Terraform deste repositório.
