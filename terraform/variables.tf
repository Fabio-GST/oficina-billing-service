variable "regiao" {
  description = "Região AWS. O Learner Lab da AWS Academy libera us-east-1."
  type        = string
  default     = "us-east-1"
}

variable "ambiente" {
  description = "Ambiente desta infraestrutura (hml ou prod). Cada ambiente tem o seu próprio state."
  type        = string

  validation {
    condition     = contains(["hml", "prod"], var.ambiente)
    error_message = "ambiente deve ser hml ou prod."
  }
}

variable "tentativas_antes_da_dlq" {
  description = "Quantas vezes a fila entrega uma mensagem antes de enviá-la à DLQ (ADR 0009)."
  type        = number
  default     = 5
}

variable "visibilidade_em_segundos" {
  description = "Tempo em que uma mensagem recebida fica invisível aguardando a confirmação do consumidor. Precisa ser maior que o processamento mais longo."
  type        = number
  default     = 60
}

variable "tipos_de_mensagem" {
  description = "Comandos da Saga que este serviço atende. Viram o filtro da assinatura no tópico; têm de coincidir com os manipuladores registrados no código."
  type        = list(string)
  default = [
    "GerarOrcamento",
    "CancelarOrcamento",
    "EstornarPagamento",
  ]
}

variable "versao_postgres" {
  description = "Versão do PostgreSQL no RDS (família postgres16 no parameter group)."
  type        = string
  default     = "16"
}

variable "classe_instancia_db" {
  description = "Classe da instância RDS. db.t3.micro cabe no crédito do Learner Lab."
  type        = string
  default     = "db.t3.micro"
}
