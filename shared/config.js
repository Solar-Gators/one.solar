/**
 * The one Supabase project every one.solar app uses (Orders, Solar Evals, the home screen).
 * Find these in Supabase: Project Settings → API.
 *
 * The publishable (anon) key is MEANT to be public: it ships to every browser, and the
 * database's row-level security protects the data. Never put the service_role / secret key here.
 */
export const SUPABASE_URL = 'https://xvacijpdfqccsigcoctg.supabase.co';
export const SUPABASE_ANON_KEY = 'sb_publishable_XI0bjN64ejNPSkG2ZCk3ZQ_rkskphBu';

/**
 * Is this the practice copy (npm run dev:fake)? Its server (tools/dev-server.mjs) puts a made-up address in place of the one
 * above, so there is no real database to reach, and serves a pretend one as orders/js/supabase.js. Always false on the live site.
 */
export const PRACTICE = SUPABASE_URL.endsWith('.invalid');
