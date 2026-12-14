# ---------------------------------------------------------------------------
# Banco do Billing Service: RDS PostgreSQL próprio, por ambiente, nas subnets
# privadas da VPC do projeto. Só os nós do EKS (onde o serviço roda) alcançam a
# porta; nenhum outro serviço tem credencial para este banco.
#
# Adaptações ao Learner Lab da AWS Academy (as mesmas do RDS do OS Service):
# - monitoring_interval = 0 e Performance Insights desligado: exigem role IAM.
# - deletion_protection = false e skip_final_snapshot = true: o ambiente é
#   criado no início da sessão e destruído no fim para poupar crédito.
# - Sem Multi-AZ (dobraria o custo).
# ---------------------------------------------------------------------------
data "aws_ssm_parameter" "vpc_id" {
  name = "/oficina/vpc/id"
}

data "aws_ssm_parameter" "vpc_cidr" {
  name = "/oficina/vpc/cidr"
}

data "aws_ssm_parameter" "subnets_privadas" {
  name = "/oficina/vpc/subnets-privadas"
}

data "aws_ssm_parameter" "sg_nos_eks" {
  name = "/oficina/eks/sg-nos"
}

locals {
  prefixo_db       = "oficina-billing-${var.ambiente}"
  vpc_id           = nonsensitive(data.aws_ssm_parameter.vpc_id.value)
  vpc_cidr         = nonsensitive(data.aws_ssm_parameter.vpc_cidr.value)
  subnets_privadas = split(",", nonsensitive(data.aws_ssm_parameter.subnets_privadas.value))
  sg_nos_eks       = nonsensitive(data.aws_ssm_parameter.sg_nos_eks.value)
}

resource "aws_db_subnet_group" "billing" {
  name        = local.prefixo_db
  description = "Subnets privadas para o RDS do Billing Service (${var.ambiente})"
  subnet_ids  = local.subnets_privadas
}

resource "aws_db_parameter_group" "postgres" {
  name_prefix = "${local.prefixo_db}-pg16-"
  family      = "postgres16"
  description = "UTC e TLS obrigatorio para o Billing Service"

  parameter {
    name  = "timezone"
    value = "UTC"
  }

  # Conexões sem TLS são recusadas; o serviço valida o certificado do RDS.
  parameter {
    name  = "rds.force_ssl"
    value = "1"
  }

  lifecycle {
    create_before_destroy = true
  }
}

resource "aws_security_group" "billing_db" {
  name        = "${local.prefixo_db}-db"
  description = "Acesso ao RDS do Billing Service: so os nos do EKS"
  vpc_id      = local.vpc_id

  tags = {
    Name = "${local.prefixo_db}-db"
  }
}

resource "aws_vpc_security_group_ingress_rule" "billing_db_eks" {
  security_group_id            = aws_security_group.billing_db.id
  description                  = "PostgreSQL a partir dos nos do EKS"
  referenced_security_group_id = local.sg_nos_eks
  ip_protocol                  = "tcp"
  from_port                    = 5432
  to_port                      = 5432
}

resource "aws_vpc_security_group_egress_rule" "billing_db_saida" {
  security_group_id = aws_security_group.billing_db.id
  description       = "Saida restrita a VPC"
  cidr_ipv4         = local.vpc_cidr
  ip_protocol       = "-1"
}

resource "random_password" "billing_db" {
  length           = 32
  special          = true
  override_special = "!#%^*()-_=+[]{}<>:?"
}

resource "aws_db_instance" "billing" {
  identifier = local.prefixo_db

  engine         = "postgres"
  engine_version = var.versao_postgres
  instance_class = var.classe_instancia_db

  allocated_storage     = 20
  max_allocated_storage = 50
  storage_type          = "gp3"
  storage_encrypted     = true

  db_name  = "billing"
  username = "billing_admin"
  password = random_password.billing_db.result
  port     = 5432

  db_subnet_group_name   = aws_db_subnet_group.billing.name
  vpc_security_group_ids = [aws_security_group.billing_db.id]
  parameter_group_name   = aws_db_parameter_group.postgres.name
  publicly_accessible    = false
  multi_az               = false

  backup_retention_period = var.ambiente == "prod" ? 7 : 1
  backup_window           = "03:00-04:00"
  maintenance_window      = "sun:04:30-sun:05:30"
  copy_tags_to_snapshot   = true

  monitoring_interval          = 0
  performance_insights_enabled = false

  auto_minor_version_upgrade = true
  apply_immediately          = true
  deletion_protection        = false
  skip_final_snapshot        = true
}

# Credenciais entregues ao CD pelo Secrets Manager (o pipeline monta o Secret
# do Kubernetes). recovery_window_in_days = 0 permite recriar com o mesmo nome
# logo depois de um destroy (ciclo de sessões do lab).
resource "aws_secretsmanager_secret" "billing_db" {
  name                    = "oficina/${var.ambiente}/billing/db"
  description             = "Credenciais do RDS PostgreSQL do Billing Service (${var.ambiente})"
  recovery_window_in_days = 0
}

resource "aws_secretsmanager_secret_version" "billing_db" {
  secret_id = aws_secretsmanager_secret.billing_db.id
  secret_string = jsonencode({
    DB_HOST     = aws_db_instance.billing.address
    DB_PORT     = tostring(aws_db_instance.billing.port)
    DB_DATABASE = aws_db_instance.billing.db_name
    DB_USER     = aws_db_instance.billing.username
    DB_PASSWORD = random_password.billing_db.result
  })
}
