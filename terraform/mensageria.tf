# ---------------------------------------------------------------------------
# Mensageria do Billing Service (ADR 0009): a fila SQS do serviço, a sua DLQ
# e a assinatura no tópico SNS do ambiente, que é criado pelo repositório
# oficina-infra-k8s e descoberto pelo SSM.
# ---------------------------------------------------------------------------
data "aws_ssm_parameter" "topico_eventos" {
  name = "/oficina/${var.ambiente}/eventos/topico-arn"
}

locals {
  topico_arn = nonsensitive(data.aws_ssm_parameter.topico_eventos.value)
}

# Mensagens que falharam em todas as tentativas ficam aqui para análise.
resource "aws_sqs_queue" "dlq" {
  name                      = "oficina-billing-${var.ambiente}-dlq"
  message_retention_seconds = 14 * 24 * 60 * 60
  sqs_managed_sse_enabled   = true
}

resource "aws_sqs_queue" "entrada" {
  name                       = "oficina-billing-${var.ambiente}"
  visibility_timeout_seconds = var.visibilidade_em_segundos
  receive_wait_time_seconds  = 20 # long polling
  message_retention_seconds  = 4 * 24 * 60 * 60
  sqs_managed_sse_enabled    = true

  redrive_policy = jsonencode({
    deadLetterTargetArn = aws_sqs_queue.dlq.arn
    maxReceiveCount     = var.tentativas_antes_da_dlq
  })
}

# Só a fila de entrada pode reencaminhar para esta DLQ.
resource "aws_sqs_queue_redrive_allow_policy" "dlq" {
  queue_url = aws_sqs_queue.dlq.id

  redrive_allow_policy = jsonencode({
    redrivePermission = "byQueue"
    sourceQueueArns   = [aws_sqs_queue.entrada.arn]
  })
}

# Só o tópico de eventos do ambiente pode entregar na fila.
data "aws_iam_policy_document" "entrega_do_topico" {
  statement {
    sid       = "EntregaDoTopicoDeEventos"
    effect    = "Allow"
    actions   = ["sqs:SendMessage"]
    resources = [aws_sqs_queue.entrada.arn]

    principals {
      type        = "Service"
      identifiers = ["sns.amazonaws.com"]
    }

    condition {
      test     = "ArnEquals"
      variable = "aws:SourceArn"
      values   = [local.topico_arn]
    }
  }
}

resource "aws_sqs_queue_policy" "entrada" {
  queue_url = aws_sqs_queue.entrada.id
  policy    = data.aws_iam_policy_document.entrega_do_topico.json
}

# O tópico recebe todas as mensagens da Saga; o filtro pelo atributo `tipo`
# entrega a este serviço apenas os comandos que ele atende. Entrega bruta: o
# corpo é o envelope do contrato e os atributos (tipo, traceparent…) chegam
# como atributos da mensagem SQS.
resource "aws_sns_topic_subscription" "entrada" {
  topic_arn            = local.topico_arn
  protocol             = "sqs"
  endpoint             = aws_sqs_queue.entrada.arn
  raw_message_delivery = true

  filter_policy_scope = "MessageAttributes"
  filter_policy = jsonencode({
    tipo = var.tipos_de_mensagem
  })

  depends_on = [aws_sqs_queue_policy.entrada]
}

# Qualquer mensagem na DLQ é uma etapa da Saga que não foi atendida.
resource "aws_cloudwatch_metric_alarm" "dlq_com_mensagens" {
  alarm_name          = "oficina-billing-${var.ambiente}-dlq-com-mensagens"
  alarm_description   = "Há mensagens na DLQ do Billing Service (${var.ambiente}): comando da Saga não processado após ${var.tentativas_antes_da_dlq} tentativas."
  namespace           = "AWS/SQS"
  metric_name         = "ApproximateNumberOfMessagesVisible"
  statistic           = "Maximum"
  period              = 60
  evaluation_periods  = 1
  threshold           = 0
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"

  dimensions = {
    QueueName = aws_sqs_queue.dlq.name
  }
}
