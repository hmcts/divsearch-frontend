# Divorce Search frontend infrastructure

The CFT application pipeline supplies the target environment. Terraform creates the frontend's Azure Managed Redis instance with TLS and a private endpoint in the target environment's core infrastructure subnet. The Redis SKU can be set per environment with `redis_sku_name`.

Provision the [shared infrastructure](https://github.com/hmcts/divsearch-shared-infrastructure) first. This configuration writes the endpoint and access key to `frontend-redis-url` and `frontend-redis-password` in that environment's vault. The frontend uses `frontend-redis-password` for Redis authentication and session signing. Jenkins Preview uses the AAT vault and Redis instance.

From this directory, validate with the Terraform version in `.terraform-version`.

```sh
terraform fmt -check
terraform init -backend=false
terraform validate
```
