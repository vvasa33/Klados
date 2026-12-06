terraform {
  required_version = ">= 1.5.0"
  required_providers {
    google = {
      source  = "hashicorp/google"
      version = "~> 7.0"
    }
  }
}

provider "google" {
  project = var.project_id
  region  = var.region
}

data "google_project" "target" {
  project_id = var.project_id
}

resource "google_artifact_registry_repository" "runner" {
  location      = var.region
  repository_id = "klados"
  format        = "DOCKER"
}

resource "google_service_account" "runner" {
  account_id = "klados-runner"
}

resource "google_service_account" "invoker" {
  account_id = "klados-vercel"
}

resource "google_secret_manager_secret" "anthropic" {
  secret_id = "klados-anthropic-api-key"
  replication {
    auto {}
  }
}

resource "google_secret_manager_secret_iam_member" "runner" {
  secret_id = google_secret_manager_secret.anthropic.id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.runner.email}"
}

resource "google_secret_manager_secret" "openai" {
  secret_id = "klados-openai-api-key"
  replication {
    auto {}
  }
}

resource "google_secret_manager_secret_iam_member" "openai" {
  secret_id = google_secret_manager_secret.openai.id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.runner.email}"
}

resource "google_secret_manager_secret_iam_member" "preview_bypass" {
  count     = var.vercel_preview_secret_id == null ? 0 : 1
  secret_id = var.vercel_preview_secret_id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.runner.email}"
}

resource "google_iam_workload_identity_pool" "vercel" {
  workload_identity_pool_id = "klados-vercel"
}

resource "google_iam_workload_identity_pool_provider" "vercel" {
  workload_identity_pool_id          = google_iam_workload_identity_pool.vercel.workload_identity_pool_id
  workload_identity_pool_provider_id = "klados"
  attribute_mapping                  = { "google.subject" = "assertion.sub" }
  attribute_condition                = "assertion.sub == ${jsonencode(var.vercel_subject)}"
  oidc {
    issuer_uri        = var.vercel_issuer
    allowed_audiences = [var.vercel_audience]
  }
}

resource "google_service_account_iam_member" "vercel" {
  service_account_id = google_service_account.invoker.name
  role               = "roles/iam.workloadIdentityUser"
  member             = "principal://iam.googleapis.com/${google_iam_workload_identity_pool.vercel.name}/subject/${var.vercel_subject}"
}

resource "google_project_iam_custom_role" "invoker" {
  role_id = "kladosRunInvoker"
  title   = "Klados Cloud Run job operator"
  permissions = [
    "run.jobs.run", "run.jobs.runWithOverrides",
    "run.executions.get", "run.executions.list", "run.executions.cancel",
  ]
}

resource "google_cloud_run_v2_job" "runner" {
  count               = var.runner_image == null ? 0 : 1
  name                = "klados-agent-runner"
  location            = var.region
  deletion_protection = true
  template {
    task_count  = 1
    parallelism = 1
    template {
      max_retries     = 0
      timeout         = "300s"
      service_account = google_service_account.runner.email
      containers {
        name  = "runner"
        image = var.runner_image
        resources {
          limits = { cpu = "1", memory = "1Gi" }
        }
        env {
          name  = "KLADOS_API_URL"
          value = var.klados_api_url
        }
        dynamic "env" {
          for_each = var.vercel_preview_secret_id == null ? [] : [var.vercel_preview_secret_id]
          content {
            name = "KLADOS_VERCEL_BYPASS_SECRET"
            value_source {
              secret_key_ref {
                secret  = env.value
                version = "latest"
              }
            }
          }
        }
        env {
          name = "OPENAI_API_KEY"
          value_source {
            secret_key_ref {
              secret  = google_secret_manager_secret.openai.secret_id
              version = var.openai_secret_version
            }
          }
        }
      }
    }
  }
  depends_on = [google_secret_manager_secret_iam_member.openai, google_secret_manager_secret_iam_member.preview_bypass]
}

resource "google_cloud_run_v2_job_iam_member" "invoker" {
  count    = length(google_cloud_run_v2_job.runner)
  name     = google_cloud_run_v2_job.runner[count.index].name
  location = var.region
  role     = google_project_iam_custom_role.invoker.name
  member   = "serviceAccount:${google_service_account.invoker.email}"
}

output "artifact_registry" {
  value = "${var.region}-docker.pkg.dev/${var.project_id}/${google_artifact_registry_repository.runner.repository_id}"
}

output "gcp_run_job" {
  value = var.runner_image == null ? null : "projects/${data.google_project.target.number}/locations/${var.region}/jobs/${google_cloud_run_v2_job.runner[0].name}"
}

output "gcp_wif_audience" {
  value = "//iam.googleapis.com/${google_iam_workload_identity_pool_provider.vercel.name}"
}

output "gcp_invoker_service_account" {
  value = google_service_account.invoker.email
}

resource "google_project_service" "profile_scheduler" {
  count              = var.enable_profile_scheduler ? 1 : 0
  service            = "cloudscheduler.googleapis.com"
  disable_on_destroy = false
}

resource "google_service_account" "profile_scheduler" {
  count      = var.enable_profile_scheduler ? 1 : 0
  account_id = "klados-profile-scheduler"
}

resource "google_cloud_scheduler_job" "profile_dispatch" {
  count            = var.enable_profile_scheduler ? 1 : 0
  name             = "klados-profile-dispatch"
  region           = var.region
  schedule         = "* * * * *"
  time_zone        = "Etc/UTC"
  attempt_deadline = "55s"

  http_target {
    http_method = "POST"
    uri         = local.profile_dispatch_url

    oidc_token {
      service_account_email = google_service_account.profile_scheduler[0].email
      audience              = local.profile_dispatch_url
    }
  }

  depends_on = [google_project_service.profile_scheduler]
}

locals {
  profile_dispatch_url = "${trimsuffix(var.klados_api_url, "/")}/internal/developer-profiles/dispatch"
}

output "profile_scheduler_api_environment" {
  value = var.enable_profile_scheduler ? {
    PROFILE_SCHEDULER_SUBJECT  = google_service_account.profile_scheduler[0].unique_id
    PROFILE_SCHEDULER_AUDIENCE = local.profile_dispatch_url
  } : null
}
