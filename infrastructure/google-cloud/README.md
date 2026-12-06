# Klados Cloud Run setup

Use an approved development Google Cloud project, Supabase database, and Vercel API deployment. The API federates its Vercel identity through Google STS and impersonates a job-scoped invoker. The runner account can read the OpenAI secret and, if configured, the Vercel preview bypass secret.

1. Enable Vercel OIDC and copy the exact issuer, audience, and subject for the chosen API deployment environment into a local copy of `example.tfvars`. Confirm the project and subject match the intended deployment. [Vercel Google Cloud federation](https://vercel.com/docs/oidc/gcp)
2. Authenticate your Google operator for Terraform. Use `gcloud auth application-default login` if you need local Application Default Credentials. In this directory run `terraform init`, then `terraform plan -var-file=dev.tfvars`. Review and apply the plan with `terraform apply -var-file=dev.tfvars`. Leave the image unset for this first apply.
3. Add an OpenAI API key as a version of the provisioned `klados-openai-api-key` secret in Secret Manager. For a protected API preview, create a separate Secret Manager secret containing the approved Vercel automation bypass value and set `vercel_preview_secret_id` to its ID. Use the same API origin for REST callbacks and MCP.
4. From the repository root, configure the registry credential helper and publish the Linux amd64 image.

```bash
REGISTRY="$(terraform -chdir=infrastructure/google-cloud output -raw artifact_registry)"
gcloud auth configure-docker "${REGISTRY%%/*}"
IMAGE="$REGISTRY/runner:milestone-4"
docker build --platform linux/amd64 -f runner/Dockerfile -t "$IMAGE" .
docker push "$IMAGE"
```

5. Set `runner_image` in `dev.tfvars` to the uploaded digest and review and apply the new Terraform plan. Set `GCP_RUN_JOB`, `GCP_WIF_AUDIENCE`, and `GCP_INVOKER_SERVICE_ACCOUNT` in the API project from the Terraform outputs. Set `EXECUTION_PROVIDER=google-cloud`, a server-only `SUPABASE_SECRET_KEY`, and a random `EXECUTION_SIGNING_SECRET` of at least 32 bytes. Preserve the existing Supabase Auth variables. Keep both API secrets out of the runner.
6. After database approval, review `supabase db push --dry-run` against the development project. Apply approved pending migrations and deploy the API branch to the Vercel environment authorized by the WIF subject.

## Live smoke

Use the existing Milestone 2 A and B smoke accounts in the test organization. Use a supported OpenAI model and set `M4_API_URL` to the approved deployment origin. For a protected preview, provide the bypass via `VERCEL_AUTOMATION_BYPASS_SECRET` in the ignored API environment. The smoke publishes fixtures and makes a billable OpenAI API call.

```bash
M4_AUTHORIZE_SMOKE=yes M4_API_URL="$PREVIEW_URL" M4_OPENAI_MODEL="$OPENAI_MODEL" \
  pnpm --filter @klados/api test:cloud
```

The smoke uses an MCP client to publish and find a requirement, create an agent, submit the same launch twice, disconnect, and retrieve the result after reconnecting. It checks that B can find the runner-authored record and that its provenance identifies the run.

## Production

The existing Klados job targets the production Nest API at `https://klados.vercel.app`. Use `production.tfvars.json` with the existing Terraform state. The runner image is pinned by digest. Vercel federation trusts the production `klados` API identity. Preview deployments need a separately scoped runner and identity before they can launch workloads again.

Configure the three GCP values from Terraform outputs on the production API project. Set `EXECUTION_PROVIDER=google-cloud` and store an independently generated `EXECUTION_SIGNING_SECRET` as a sensitive production variable. The runner reads the existing OpenAI secret from Google Secret Manager.

For a billable production check, run the existing cloud smoke against the production API with the authorized test employees. Verify the resulting Cloud Run ID, bounded token usage, and finding retrieval by the second employee. For structural refresh, verify the connected repository's snapshot revision after a real default-branch push.
