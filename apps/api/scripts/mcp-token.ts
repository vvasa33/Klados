import { createClient } from "@supabase/supabase-js"

async function issueToken() {
  const { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, KLADOS_EMAIL, KLADOS_PASSWORD } = process.env
  if (!SUPABASE_URL || !SUPABASE_PUBLISHABLE_KEY || !KLADOS_EMAIL || !KLADOS_PASSWORD) {
    throw new Error("Set SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, KLADOS_EMAIL and KLADOS_PASSWORD")
  }
  const client = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  })
  const { data, error } = await client.auth.signInWithPassword({ email: KLADOS_EMAIL, password: KLADOS_PASSWORD })
  if (error || !data.session) throw new Error("Supabase password sign-in failed")
  process.stdout.write(data.session.access_token)
}

void issueToken()
