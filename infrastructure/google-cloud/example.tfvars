project_id      = "your-development-project"
region          = "us-central1"
klados_api_url  = "https://your-approved-api-preview.vercel.app"
vercel_issuer   = "https://oidc.vercel.com/your-team"
vercel_audience = "https://vercel.com/your-team"
vercel_subject  = "owner:your-team:project:your-api-project:environment:preview"
# Set after pushing the Linux amd64 image. Prefer an immutable digest.
# runner_image = "us-central1-docker.pkg.dev/your-development-project/klados/runner@sha256:..."
# For a protected Vercel preview, use an existing Secret Manager secret ID.
# vercel_preview_secret_id = "klados-vercel-preview-bypass"
