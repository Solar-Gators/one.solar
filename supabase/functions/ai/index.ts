/**
 * ai — the address a person's own AI connects to: https://<project>.supabase.co/functions/v1/ai
 *
 * NOT TURNED ON: it isn't in supabase/config.toml, so merging doesn't deploy it. The steps are in docs/ai-access.md.
 *
 * It holds no power of its own. It uses the public key and the caller's own token, never the service key, so the database
 * decides everything (ai_tools, ai_run). It writes nothing to the log about what was asked or answered.
 *
 * "Verify JWT" must be off for it: an AI app's first call has no sign-in yet and must get the 401 that says where to sign in.
 * Supabase's API checks the token's signature and expiry on every database call.
 *
 * Provided by Supabase: SUPABASE_URL and the public key. Optional secret, only with a custom domain:
 *   AI_PUBLIC_URL   this function's public address, if it isn't <SUPABASE_URL>/functions/v1/ai
 */
import { handleMcp, resourceMetadata, supabaseRpc } from '../_shared/ai-mcp.js';

// deno-lint-ignore no-explicit-any
declare const Deno: any;

function publicKey(): string {
  try {
    const keys = JSON.parse(Deno.env.get('SUPABASE_PUBLISHABLE_KEYS') || '{}');
    if (keys.default) return keys.default;
  } catch { /* the older name below */ }
  return Deno.env.get('SUPABASE_ANON_KEY') || '';
}

const url: string = Deno.env.get('SUPABASE_URL');
const key = publicKey();
const resource: string = (Deno.env.get('AI_PUBLIC_URL') || `${url}/functions/v1/ai`).replace(/\/$/, '');

Deno.serve((req: Request) => {
  if (req.method === 'GET' && new URL(req.url).pathname.endsWith('/oauth-protected-resource')) {
    return resourceMetadata({ resource, issuer: `${url}/auth/v1` });
  }
  return handleMcp(req, {
    rpcFor: (token: string) => supabaseRpc({ url, key, token }),
    metadataUrl: `${resource}/oauth-protected-resource`,
  });
});
