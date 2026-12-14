# Contrato com o pipeline de deploy: o CD lê estes parâmetros para montar o
# ConfigMap e o Secret do serviço, sem depender do state do Terraform. A senha
# do banco fica só no Secrets Manager.
locals {
  parametros = {
    "/oficina/${var.ambiente}/billing/fila-url"       = aws_sqs_queue.entrada.url
    "/oficina/${var.ambiente}/billing/dlq-url"        = aws_sqs_queue.dlq.url
    "/oficina/${var.ambiente}/billing/db/secret-name" = aws_secretsmanager_secret.billing_db.name
    "/oficina/${var.ambiente}/billing/db/endpoint"    = aws_db_instance.billing.address
  }
}

resource "aws_ssm_parameter" "billing" {
  for_each = local.parametros

  name  = each.key
  type  = "String"
  value = each.value
}
