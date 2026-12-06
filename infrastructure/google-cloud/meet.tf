variable "enable_meet_pilot" {
  type    = bool
  default = false
}

resource "google_service_account" "meet_ingress" {
  count      = var.enable_meet_pilot ? 1 : 0
  account_id = "klados-meet-ingress"
}

resource "google_pubsub_topic" "meet" {
  count = var.enable_meet_pilot ? 1 : 0
  name  = "klados-meet-events"
}

resource "google_pubsub_topic_iam_member" "meet" {
  count  = length(google_pubsub_topic.meet)
  topic  = google_pubsub_topic.meet[count.index].name
  role   = "roles/pubsub.publisher"
  member = "serviceAccount:meet-api-event-push@system.gserviceaccount.com"
}

resource "google_service_account_iam_member" "meet_pubsub_token" {
  count              = length(google_service_account.meet_ingress)
  service_account_id = google_service_account.meet_ingress[count.index].name
  role               = "roles/iam.serviceAccountTokenCreator"
  member             = "serviceAccount:service-${data.google_project.target.number}@gcp-sa-pubsub.iam.gserviceaccount.com"
}

resource "google_pubsub_subscription" "meet" {
  count                = length(google_pubsub_topic.meet)
  name                 = "klados-meet-events"
  topic                = google_pubsub_topic.meet[count.index].id
  ack_deadline_seconds = 20

  expiration_policy {
    ttl = ""
  }

  push_config {
    push_endpoint = "${var.klados_api_url}/internal/meet/events"
    oidc_token {
      service_account_email = google_service_account.meet_ingress[count.index].email
      audience              = "${var.klados_api_url}/internal/meet/events"
    }
  }

  depends_on = [google_service_account_iam_member.meet_pubsub_token]
}

resource "google_cloud_scheduler_job" "meet" {
  count            = length(google_service_account.meet_ingress)
  name             = "klados-meet-reconcile"
  region           = var.region
  schedule         = "* * * * *"
  time_zone        = "Etc/UTC"
  attempt_deadline = "90s"

  http_target {
    uri         = "${var.klados_api_url}/internal/meet/reconcile"
    http_method = "POST"
    oidc_token {
      service_account_email = google_service_account.meet_ingress[count.index].email
      audience              = "${var.klados_api_url}/internal/meet/reconcile"
    }
  }
}

output "meet_ingress_service_account" {
  value = try(google_service_account.meet_ingress[0].email, null)
}

output "meet_pubsub_topic" {
  value = try(google_pubsub_topic.meet[0].id, null)
}

output "meet_push_subscription" {
  value = try(google_pubsub_subscription.meet[0].id, null)
}
