variable "project_id" {
  type = string
}

variable "region" {
  type    = string
  default = "us-central1"
}

variable "runner_image" {
  type    = string
  default = null
}

variable "openai_secret_version" {
  type    = string
  default = "latest"
}

variable "klados_api_url" {
  type = string
  validation {
    condition     = can(regex("^https://[a-zA-Z0-9.-]+$", var.klados_api_url))
    error_message = "Provide the HTTPS origin of the approved Klados API deployment."
  }
}

variable "vercel_issuer" {
  type = string
}

variable "vercel_audience" {
  type = string
}

variable "vercel_subject" {
  type = string
}

variable "vercel_preview_secret_id" {
  type    = string
  default = null
}

variable "enable_profile_scheduler" {
  type        = bool
  default     = false
  description = "Dispatch opted-in developer profile learning every minute through the Klados API."
}
