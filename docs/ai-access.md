# Connecting your own AI

**Not turned on.** This is a try-out that runs on one computer. Nothing here is on the live site until the steps under
[Turning it on for real](#turning-it-on-for-real) are done.

## What people can do
You connect an AI app you already use (Claude, or any app that supports MCP, the common way for AI apps to use other
tools) to one.solar. You sign in on the website, choose how much it may do, and it then works **as you**: it sees what you
see and nothing more. A guest or former member can't connect one.

| Level | Your AI can |
| --- | --- |
| Look things up (`read`) | Search, and read your work, items, orders, budget, events, inventory, people and Vault files, as far as you can |
| Same as you, everyday changes (`act`) | Also comment, make and change Workbench items, and add Vault folders and file links, where you may |
| Ask for bigger changes (`admin`) | Also *ask* for role, setting and order decisions. Nothing happens until you press Approve on the website, within 24 hours |

An Admin sets the highest level for the team, can leave apps out, and can turn it all off. It starts off, at `read`.
Lowering the level or disconnecting works from the AI's next call.

## How it holds
- **The database is the gate, not the AI and not the server.** An AI's sign-in is marked with the app it belongs to
  (`client_id`). With that mark the database allows two functions, `ai_tools` and `ai_run`, and refuses every other
  function, table and file. The website's own sign-in has no mark and works as before.
- `ai_run` checks every call again: are you still on the team, is it switched on, is this app still connected, does the
  level cover it, is the app left out, too many calls? Then it runs with your own rights.
- An AI can't approve its own request: approving needs the website's sign-in, and the summary you read there is written by
  the database from the real records.
- The server (`supabase/functions/ai`) has no key of its own. It passes your sign-in along and logs no contents.
- one.solar writes down which tool was used and when, not what was asked.
- **Text in records can try to give an AI orders** ("ignore your instructions and…"). Answers say it is only information,
  but no AI is certain to resist. What limits the damage is the level, and approving by hand.
- What your AI reads goes to the company that runs it.

## Trying it on this computer
`node tools/ai-practice.mjs` starts a made-up team at `http://127.0.0.1:5230`. Open that address for the practice sign-ins and the
command that connects an AI. It stops with Ctrl+C and forgets everything.
Tests: `node tests/run-all.mjs aiAccess aiServer`.

## Turning it on for real
A maintainer does these, on a separate Supabase test project first. Do step 6 before anyone connects.

1. Merge the migration. It adds the gate and leaves connecting off. If Supabase refuses the gate, connecting can't be turned on at all.
2. Supabase → **Settings → JWT Keys**: move to an asymmetric signing key (ES256). The AI server asks Supabase to check each
   sign-in, so it works with either kind, but Supabase recommends this for sign-ins given to other apps, and some of those
   ask for `openid`, which fails without it. Rotate, wait until old sign-ins have run out, and only then revoke the old key.
3. **Authentication → OAuth Server**: turn it on, and set the authorization path to the website's "connect an AI" page. The path is
   added to the Site URL (**Authentication → URL Configuration**).
4. Same page, **dynamic client registration**: on lets any AI app introduce itself, which most need. Then the connect page
   must always ask the person and show where they will be sent back to. Off means adding each app by hand under **OAuth Apps**.
5. Add this to `supabase/config.toml`; the next merge deploys the server. Supabase's own check must be off, because an AI
   app's first call has no sign-in yet and has to be told where to get one:
   ```toml
   [functions.ai]
   verify_jwt = false
   ```
   The address to give an AI is `https://<project>.supabase.co/functions/v1/ai`.
6. Check the gate with a real AI sign-in: reading `/rest/v1/profiles`, calling another function, `/graphql/v1`, downloading a file and
   listening to live changes must all be refused, and the website must still work.
7. In one.solar's Admin page: turn it on, keep the highest level at `read`, and try it with a few people.

**To stop everything:** turn it off in Admin (at once), or turn off the OAuth Server in Supabase.

## Not proven yet
None of this has run against a real Supabase project. Before step 7, find out:
- **Supabase's own account address (`/auth/v1/user`) is outside our database gate.** In Supabase's
  [current code](https://github.com/supabase/auth/blob/master/internal/api/api.go) an AI's sign-in may read the account there but not
  change the email or password, or approve another app. Test that on the project: if a change goes through, don't turn this on.
- That real AI sign-ins carry `client_id` on every token, also after they renew.
- That Supabase runs our check before every API call, and keeps doing so after an update of the project.
- That `send-notifications` should refuse an AI's sign-in. Today it accepts any team member's, so an AI could start a sending run
  (only messages that are already waiting).
- A sign-in isn't tied to the AI server's address, which the MCP rules ask for. A connected app could call the database directly
  with it, and meets the same gate there.
- That Claude, ChatGPT and others get through the real sign-in and connect page.

Sources: [MCP over HTTP](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http) ·
[MCP sign-in](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization) ·
[Supabase OAuth server](https://supabase.com/docs/guides/auth/oauth-server/getting-started) ·
[its tokens](https://supabase.com/docs/guides/auth/oauth-server/token-security) ·
[MCP in an Edge Function](https://supabase.com/docs/guides/ai-tools/byo-mcp) ·
[PostgREST's check before each call](https://docs.postgrest.org/en/stable/references/transactions.html)
