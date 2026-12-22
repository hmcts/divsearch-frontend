data "azurerm_key_vault" "divsearch" {
  name                = "${var.product}-${var.env}"
  resource_group_name = "${var.product}-${var.env}"
}

data "azurerm_subnet" "redis_private_endpoint" {
  name                 = "core-infra-subnet-2-${var.env}"
  resource_group_name  = "core-infra-${var.env}"
  virtual_network_name = "core-infra-vnet-${var.env}"
}

module "redis" {
  source = "git@github.com:hmcts/terraform-module-azure-managed-redis?ref=main"

  product                            = var.product
  component                          = var.component
  env                                = var.env
  location                           = var.location
  common_tags                        = var.common_tags
  sku_name                           = var.redis_sku_name
  public_network_access              = "Disabled"
  create_private_endpoint            = true
  subnet_id                          = data.azurerm_subnet.redis_private_endpoint.id
  access_keys_authentication_enabled = true
  client_protocol                    = "Encrypted"
  clustering_policy                  = "EnterpriseCluster"

  private_dns_zone_ids = [
    "/subscriptions/${var.private_dns_subscription_id}/resourceGroups/core-infra-intsvc-rg/providers/Microsoft.Network/privateDnsZones/privatelink.redis.azure.net"
  ]
}

resource "azurerm_key_vault_secret" "frontend_redis_url" {
  name         = "frontend-redis-url"
  value        = "rediss://${module.redis.hostname}:${module.redis.port}"
  key_vault_id = data.azurerm_key_vault.divsearch.id
}

resource "azurerm_key_vault_secret" "frontend_redis_password" {
  name         = "frontend-redis-password"
  value        = module.redis.primary_access_key
  key_vault_id = data.azurerm_key_vault.divsearch.id
}
