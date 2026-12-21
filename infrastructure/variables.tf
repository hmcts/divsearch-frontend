variable "product" {
  description = "CFT product name supplied by Jenkins."
  type        = string
  default     = "divsearch"
}

variable "env" {
  description = "CFT target environment supplied by Jenkins."
  type        = string
}

variable "location" {
  description = "Azure region for the product resources."
  type        = string
  default     = "UK South"
}

variable "component" {
  description = "CFT component name supplied by Jenkins."
  type        = string
  default     = "frontend"
}

variable "common_tags" {
  description = "CFT resource tags supplied by the common pipeline."
  type        = map(string)
}

variable "redis_sku_name" {
  description = "Azure Managed Redis SKU for the target environment."
  type        = string
  default     = "Balanced_B1"
}

variable "private_dns_subscription_id" {
  description = "Subscription containing the CFT shared private DNS zones."
  type        = string
  default     = "1baf5470-1c3e-40d3-a6f7-74bfbce4b348"
}
