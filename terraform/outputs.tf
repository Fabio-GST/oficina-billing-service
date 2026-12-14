output "banco_endpoint" {
  description = "Endereço do RDS PostgreSQL do serviço."
  value       = aws_db_instance.billing.address
}

output "banco_segredo" {
  description = "Segredo do Secrets Manager com as credenciais do banco."
  value       = aws_secretsmanager_secret.billing_db.name
}

output "fila_url" {
  description = "URL da fila SQS de entrada."
  value       = aws_sqs_queue.entrada.url
}

output "dlq_url" {
  description = "URL da DLQ."
  value       = aws_sqs_queue.dlq.url
}

output "topico_arn" {
  description = "Tópico SNS de eventos do ambiente (criado pelo oficina-infra-k8s)."
  value       = local.topico_arn
}
