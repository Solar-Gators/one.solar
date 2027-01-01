# Connecting your own AI

**Open to everyone on the team since migration 133**, at two levels. It works once the steps under [Turning it on](#turning-it-on) are done; until then the
server answers every call with 401.

## What people can do
You connect an AI app you already use (Claude; others that take an MCP address, the common way for AI apps to use other
tools, may work too) to one.solar. You sign in on the website, choose how much it may do, and it then works **as you**: it sees what you
see and nothing more. Guests and former members can't connect one.

| Level | Your AI can |
| --- | --- |
| Read only (`read`) | Search, and read your work, items, orders, budget, events, inventory, people and Vault files, as far as you can |
| Everyday changes (`act`) | Also comment, make and change Workbench items (steps and Build requests too), answer your event invitations, save an order as your own draft, and make the other everyday changes you can make. And *prepare* approvals, money, roles, settings and access, where you could do it yourself: a decision on an order, a role change, a simple setting, access to the wiring. Nothing of that happens until you confirm it on the website, within 24 hours. A waiting request is in your Inbox and on Today |

An Admin sets the highest level for the team, can leave apps out, and can turn it all off. It starts off, at `read`.
Lowering the level or disconnecting works from the AI's next call.

### Fewer, shorter look-ups (migration 132)

An AI reads every earlier answer again with each new question, so many small look-ups use up someone's plan. What keeps it low:

- **`spending`** adds the money up in the database: by category, subsystem, vendor, month, person or order. Purchases added in Finances count only for people who see Finances.
- **`subsystem_overview`** gives a subsystem or division in one answer, from the same lookup as the PLM Vault (`subsystem_around`, 131). Apps left out for AIs are left out of it.
- **Filters and totals** on `list_items`, `list_orders` and `people_find`; `ids` opens up to ten items or orders at once.
- **Search by separate words**, also in what an order contains: "M5 bolts" finds "Bolt, M5x20". When wiring of the current car fits too, `wiring` has the best one's name and what it is, and names `gatorwire_find`.
- **Tables:** lists of three or more go out as `columns` and `rows` (`compact` in `ai-mcp.js`), and Amazon links without their tracking.

- **Since 168:** lists give 15 rows and the total (`limit` up to 50), what is the same in every row is said once (`same`), and empty things are left out.
  An app may keep the tool list for five minutes; a tool that was turned off since is still refused.

- **Since 182 every list goes on.** With more than fits, the answer says "Go on with skip 15"; the last page says nothing of the kind. A new list takes `skip` beside `limit`,
  hands `ai_list` its rows with `limit 50 + ai_skip(a)` in an order without ties (an id at the end), and the count of all as `of`. `tests/aiLists.test.mjs` finds one that forgot.
  `skip` only moves on inside what the person may see. `search` finds at most 20 of each kind, and says so.
- **A change that got no answer** (the line broke, or it took longer than 20 seconds) may have been saved. The AI is told to look first, not to try again. `CHANGES` in
  `ai-mcp.js` says which tools change something; a new one that does belongs there.
- **"Do we have it already?"** (`orders_already_have`) also looks for the words of a name, on the shelf and in open orders, and says which it found and which not. The hints on the
  request page still want the same name, number or link.
- **What hangs together comes along:** `get_item` gives an item's sub-items, what it waits on and holds up, and its links both ways (several items at once: one line for each). `get_order`, `inventory_find` and
  `inventory_part` name the Workbench work linked to them as `work`, open work first (up to 50; a line each and up to 10 when several are opened, with how many more). Work in a Space the person can't open isn't named or counted there.
- **More filters:** `list_items` by car, label and the days it was finished; `list_events` by words and between two days, past ones too.
- **Tools that would always refuse a person aren't in their list** (`budget_summary`, `request_role_change`, `request_setting_change` for most members). In `ai_catalog()` such a tool names the rights as
  `permissions` or a check as `may`, like an ability. That only shortens the list: an AI app with an older copy can still call it, and the refusal is where it was.

When adding a tool, ask first whether a filter on one that's there would do: every tool's description is read in every chat. A member's list stays under 3,150 tokens (`tests/aiFuller.test.mjs`).

### The same as you, and never more (migration 168)

- **Long texts.** One item or order opened by itself comes whole. Several at once are cut, say so, and leave out the version that a new
  description needs. A text that is only the beginning of what is there is refused.
- **Two people at once.** A change to a description or to answers needs the version the AI read. If somebody changed the item since, nothing is saved and the AI hears
  who changed what. For one value (a date, a name, a move) the version is optional, and the answer says what it was before.
- **Fields the team shows to leads only** (Admin → Request page) are left out for the same people as on the page, also in search, filters and sums.
- **An app left out** in Admin → AI access is left out of every answer, not only of its own tools.
- **Moves:** `get_item` lists only those this person can make, and what a move asks for. Moves that need an approval are named, never made.
- **Events:** an answer to an invitation goes through `ev_rsvp`, like the buttons on the event's page. Only somebody invited, not after it is over or cancelled.
- **CE Scope Map:** `scope_map` reads it for anyone on the team, as its page does (`ai_scope_map`), and says it is preliminary. Jobs of a division that neither owns a topic nor helps are left out, as on the page; `scope_open` gives them as `kept_not_shown` to people who can change the map (181). 162's own functions stay closed to AIs; changes go through doors of their own (`scope_save`, `scope_undo` and more), with the same checks.
- **Solar Evals:** `evals` reads through the same read rules as the pages. On top of them, nobody's AI says that an eval about them exists before
  they may read it as its subject, even if a role lets them read every eval. Nothing is written or shared. Admin → AI access → Solar Evals turns it on and off.
- **Orders:** `create_order_draft` only ever saves a draft (new, or from an earlier order like "Order again"). The person opens the link, adds what is missing (a
  receipt for a refund) and submits it. The same draft asked for twice in a day is saved once.
- **Build requests:** `create_item` answers with the form's questions if one is missing. An AI can't add files or pictures: it is told to say so, with the link.

### Everything else, through three doors (migration 173)

"If someone can do or see something themselves, their AI should too." There are far more things than tools fit in a list that every chat reads, so the rest is behind three tools:

- **`abilities`** finds what there is, by words or by app, and says what each takes. It shows only what this person can use right now.
  The two best come whole, eight more in a line each. It also names the everyday tools, but none that would refuse this person. It knows other forms of a word, and other words for a thing
  (`ai_other_words`, and `ai_tool_words` for the everyday tools). Something isn't found by what people call it? Add the word to the ability's own `words` first, and a phrase to `tools/ai-bench/phrases.mjs`.
- **`search`** and **`team_files_find`** look a second time when nothing has all the words as typed: with their beginnings, without words like "order" or "file", and a file also by its folder. `looked_for` says so.
  Still nothing? Then `search` gives the closest (`ai_closest`, 186): at most five records that hold at least half of the words, the rare ones counting more, each with what wasn't found in it (`missing`), and the answer says it is no full match.
  It knows common endings (`ai_word_forms`) and the team's short words (`ai_short_words`: "sim" is simulation). A short word is missing there? Add a line. It reads the same tables as the person, with the conditions `search` has: a new kind of record in `search` belongs in both.
- **`look_up`** uses one that reads. **`do`** uses one that changes something, or that *prepares* it: then nothing happens until the person confirms on the website.
- `ai_run` checks all of it as before, by the ability's own level and app. **My account → Your AI** names the ability, and the record it changed.
- What can't be done is answered with what is possible instead: another ability, another level, or the page on the website.

**Adding an ability.** One row in the register `ai_abilities` and one function `aix_<name>(fields jsonb)`, in the app's own migration, ending with `select ai_abilities_add('[…]')`.
The function is never `security definer`: it runs as the person and calls the function the page uses, never a copy of its rules. A *prepare* one has a second function, `aix_<name>_shows`,
that says from the records what would happen; the yes counts only for exactly that (`ai_request_confirm`). Changing one thing in a record that is saved whole goes through `ai_changed`, which asks for the version.
**Events, people, evals, the scope map, the Alumni page, the new season and Admin** are in `ai_people_and_events`:

- An eval may be about the reader, so everything goes through `ai_eval_ok`, and evals are never named in handing over work or in the list of sent messages. `aix_eval()` has one refusal for "no such eval" and "not yours to know".
- A page function that refuses AIs has its work in a closed `…_do` function. The page's function and the AI's door (`ai_…`) each check, then call it.
- `aix_rows()` makes rows [label, text] of what isn't empty; `aix_change()` one of [label, old, new], or "stays". Nothing is cut on the confirm page.
- What the page adds up itself is written again in SQL only with a test that compares the two: what was left over (`aix_season_left` with orders/js/seasonMath.js), the cards of the home screen (`aix_home_apps` with hub/apps.js), the map's colors (`aix_tones` with shared/look.js).
- `ai_eval_check_kind()` runs the database's check of a kind's settings before the person is asked. `aix_people_fill_places` says who has no place now, never who gets one: that would say about whom there is an evaluation. `aix_not_with()` refuses a field that would be ignored. `aix_on()` asks if an app is left out for AIs.
- Words that go on the public Alumni page get the page's own warnings (`aix_public_flags`, compared with `sgaa/idea.js` in `tests/aiAlumni.test.mjs`).

The comments in 173 say the rest; `tests/aiEverything.test.mjs` shows each kind on a made-up table, and goes through every real one.

#### GatorWire
The first app behind them. Every rule about who may look, change, give access or lock is GatorWire's own (134): these call the functions its page calls.

| | |
| --- | --- |
| Anyone on the team | `gatorwire_look` (one thing pin by pin and where each pin ends up, a box with every wire that goes there, or one wire), `_wires`, `_find`, `_checks` (what is unfinished), `_history`, `_overview`, `_ask_access` |
| Whoever may change the wiring | `_set` (gauge, color, length, harness, part, notes), `_add_wires`, `_remove_wires`, `_pins`, `_add_connector`, `_rename`, `_name_version`, `_restore` |
| Whoever may give access | `_access`, `_rename_car`; prepared for a yes on the website: `_give_access`, `_end_access`, `_answer`, `_lock`, `_start_car` (a copy), and for Admins `_divisions` |

- An AI never gets or sends the project file. It names a small change, and the database puts that into the project as it is now and saves it with the page's `gw_save`.
- Each change names the version the AI read. If the same wires or things were changed since, nothing is saved; a teammate's change elsewhere on the car stays, and both are kept.
- **Each save of an AI is its own row under Older versions** (`by_ai`), never joined with what its person saved by hand in the same ten minutes. Going back to before the AI gives the handwork back.
- A pin with a new name keeps its name's other places too: plugs mated pin to pin, pins joined inside a splice, and where a signal starts.
- What only the page's own code refuses is refused here too: two pins with one name, removing a pin that has a wire, a name that is taken, a length that isn't one, a link that isn't one.
  Which wire goes where, what is missing and how a detail is written are rules in `tools/gatorwire/runs.js` and `facts.js`; the database has them in SQL, and `tests/aiGatorwire.test.mjs` compares the two. **Change one, change the other.**
- Only on the website: the drawing itself (boxes and items, their names, placing a new connector), the legend, an empty car or one from a file, and exports.

**The sign-in page** (`admin_sign_in_page`): its title, text, links and the picture's description are prepared, and the person confirms them. The picture itself is chosen on the website, like the logo.

**A role's first week and the accounts to hand over** (`admin_first_week`, `admin_season_accounts`, 191) are prepared the same way. How to connect an AI can only be changed on the website.

**At which level preparing is open** is decided by one function, `ai_prepare_level()`: `act`, so every AI with "Everyday changes" may prepare, where its person could do the same. A team limit of `read` closes it.

### Many at once, and what an AI changed (migration 185)

- **`do` takes `list`**: up to 25 sets of fields for one ability, for those marked `many` in the register. Each entry goes through the door like a change of its own (`ai_many_begin`: fields; `ai_ability_run`: level, app, rights,
  approvals), is done or refused alone, counts towards the 60 in a minute and 1,000 in a day, and has its own line in the log. The answer names the refused ones by their place.
- **Marking one** (`"many": []` in `ai_abilities_add`; what may not be in a list goes between the brackets, like `changes.ask_approval`): only when it tells nobody or leaves a line in the Inbox, and its answer says what was there before.
  Never what adds money, gives access, decides, submits or writes to people in somebody's name. What is prepared can't be marked. `tests/aiMany.test.mjs` has the list: one more is a question for the owner.
- **Whoever is told, is told once** (`ai_many_tell`): no email about Workbench items, one Inbox line of a kind for each Space, one email about sponsors or shifts. Its lines keep their items and share a `batch`; the Inbox counts and names them when it is opened.
- **A list of one** is a change like any other, emails and approvals too (`ai_single`). **A heavy list** is refused before anything happens (`ai_list_weight`): steps, labels, helpers and long texts add up to at most 60.
- **The same new thing twice within ten minutes** is asked about ("made 2 minutes ago (BAT-12)"); `again` makes it once more. For what makes something (`makes` in the register), never for what goes back and forth. Only a fingerprint is kept
  (`ai_made`). It counts for ten minutes and is deleted at anybody's next call, or with the timed work.
- **`my_ai_changes`** gives a person's own list to their AI. An ability that changes a record says which in `about`; the test fails for a new one that doesn't.

### Workbench, the Inbox and around any record (migration 175)

- **Names:** `workbench_…` for Spaces and items, `inbox_…`, `my_week`, `first_week`, and `record_…`, `watching`, `recently_deleted` for what every app has. `workbench_item`, `workbench_items`,
  `workbench_create_items` and `workbench_change_item` are the fuller versions of `get_item`, `list_items`, `create_item` and `update_item`.
- **The everyday tools**: `update_item` also takes priority, stuck, steps and labels, `get_item` says what an item waits on, and `list_items` says which states there are when one is asked for that nobody has.
- **Stuck, and asking somebody:** `workbench_ask_help` (195) is the page's "Who can help?". The question is in the other person's `inbox_waiting`, and a `comment` of theirs on the item answers it.
- **Asked for, or decided:** an AI may ask for an approval (`ask_approval`), never when its person could give it themselves. Approving, access, settings, deleting and more than 25 items at once wait for the person.
- **On the confirm page**: every field the AI passes is there in full, with what is there now, or it is refused. `tests/aiWorkbench.test.mjs` tries each field of each prepared ability; a new ability or field needs a line there.
- **Many at once**: the page lists which items stay as they are and why (`ai_work_cannot`). If the change itself refuses any other, nothing is changed.
- **Copies of a page's rule**, each held against the page's code in `tests/aiWorkbench.test.mjs`: "On schedule?" (`ai_work_on_schedule`), the workload, repeating dates (`ai_work_days`) and what a copy of an item takes along.
- **Only on the website:** states and moves, importing a set-up, uploading and removing files, sharing a view, how a page looks, the forecast and critical path, deleted evaluations.

## How it holds
- **The database is the gate, not the AI and not the server.** An AI's sign-in is marked with the app it belongs to
  (`client_id`). With that mark the database allows two functions, `ai_tools` and `ai_run`, and refuses every other
  function, table and file. The website's own sign-in has no mark and works as before.
- `ai_who_may` says who may use this at all: everyone on the team. Every function here asks it, so someone taken off the team loses
  their AI at the next call. (Back on the team, the same connection works again.)
- An AI never makes a Workbench move that needs an approval, even if you could approve it yourself, and nothing it does may set off a Space's rule
  that makes one or drops an approval somebody is waiting for. Those are for a person, on the website (an AI can ask for the approval, or prepare the decision).
- `ai_run` checks every call again: may you use this, are you still on the team, is it switched on, is this app still connected, does the
  level cover it, is the app left out, too many calls? Then it runs with your own rights.
- What a role allows is written down when an AI asks to give it to somebody. If that changed before you approve, nothing is done.
- **An AI prepares, its person confirms** (`ai_request_confirm`). That needs the website's sign-in. The page shows what the records say at that moment (`ai_request_facts`): the
  order with its items, total and budget, or the person with their roles before and after. The AI's own words are only its note, marked as such.
  - The yes carries a fingerprint of what was shown. If any of it changed, or the order or roles aren't as they were when it was prepared, nothing happens.
  - One yes for each. There is no "approve all", at most 20 can wait, and a newer one about the same record takes the place of the last.
  - It runs through the same functions as the site's own buttons, with the rights you have when you press. It counts as your change, under your name.
  - Where the page keeps a history with room for a note, that says "Prepared by their AI, confirmed by" and your name too: an order, a person's roles, a setting. GatorWire's access and
    locks have no such list; there only your own "Your AI" page shows that an AI prepared it.
  - Nothing is cut on that page: a change shows what is there now and what will be, each in full. What is too long for a page is refused when the AI prepares it.
- **The server checks the gate itself** before it serves a tool: with the AI's own sign-in it tries to read a table and to list files. If the table isn't
  refused in the gate's own words, a file is listed, or there is no clear answer, it serves nothing and the AI says why. A pass counts for a minute.
- The server (`supabase/functions/ai`) has no key of its own. It passes your sign-in along and logs no contents.
- **The log** (`ai_log`) keeps which tool was used and when, and of a change also which record: a kind and a number or id ("item BAT-12"), never a name or a text (`ai_about`, `ai_log_about`). Not what was asked,
  and not what was only looked at. Its own person sees it, on **My account → Your AI → What your AI changed**; an Admin sees counts. A line is shown for 180 days and then deleted (at the person's next call, or with the timed work). An evaluation is never named.
- **Text in records can try to give an AI orders** ("ignore your instructions and…"). Answers say it is only information,
  but no AI is certain to resist. What limits the damage is the level, and approving by hand.
- What your AI reads goes to the company that runs it.

- **Connecting:** the AI app sends you to Supabase, which sends you to `/connect-ai/` → My account → "Connect …?". That page
  shows the app's name and the address you go back to, both as Supabase gave them. Allow first writes our own connection with the level you chose, and
  only then approves the app in Supabase; if that fails, ours is taken back.
- Supabase lets an app you allowed before straight through without asking. So the page first makes Supabase forget every app
  that isn't connected here. Disconnecting makes it forget that one. Don't use this Supabase project's OAuth server for anything else.

## Trying it on this computer
`node tools/ai-practice.mjs` starts a made-up team at `http://127.0.0.1:5230` (there the team's limit is the highest). Open that address for the practice sign-ins and the
command that connects an AI. It stops with Ctrl+C and forgets everything.
**Does an AI find it, and in how many calls?** `node tools/ai-bench/run.mjs` (half a minute, free, no AI is asked) searches with the 121 phrases of `phrases.mjs` and walks 20 real
requests of `tasks.mjs` on a made-up team. It fails when an answer is wrong, takes a call more, or got longer. `tests/aiBench.test.mjs` runs it when the AI part changed. After a change for the
better: `--update`, and say in the pull request what changed. A quarter of the phrases is held back: they are counted, never named, so the search isn't tuned to them.

Tests: `node tests/run-all.mjs aiAccess aiServer` and `npx playwright test tests/e2e/ai.spec.mjs`.

## Turning it on
The person who owns the Supabase project does these, in this order. Nothing here signs anyone out.

1. **Merge.** Then in Supabase → **Edge Functions**, check that `ai` is in the list with "Verify JWT" off. (If `ai` failed to deploy, the rest of the site is fine.)
2. **Check the signing key.** Supabase → **Settings → JWT Keys**. If the current key says ECC (P-256) or RSA, go on to step 3.
   If it says Legacy HS256, you can also go on: see [About the signing key](#about-the-signing-key).
3. **Check the Site URL.** **Authentication → URL Configuration**: it must be `https://one.ufsolargators.org` with no folder after it (a last slash is fine).
4. **Authentication → OAuth Server:**
   1. Turn on **Enable the Supabase OAuth Server**.
   2. **Authorization Path**: `/connect-ai/` (with both slashes).
   3. Turn on **Allow Dynamic OAuth Apps** and confirm. Claude introduces itself this way. It means any app may *ask* any
      member to sign in. The Allow button isn't what keeps others out: someone could get a sign-in for an app without our page. The check before
      each request (it refuses everything but the two AI functions) and `ai_run` (it refuses anyone who isn't on the team) do that.
   4. **Save**.
5. **one.solar → Admin → AI access:** keep "Read only", and turn on **Let people connect their own AI**. If the switch is greyed out, the
   database's check isn't in place or doesn't run: stop, look at the migration's warnings, and do step 1 of [Checking the gate](#checking-the-gate).
6. **Connect one AI** (next section) on **Read only**, and ask it "Who am I on one.solar?". The server checks by itself that an AI reaches nothing but its
   tools, and refuses to work if it isn't so: if you get your name, that check passed. Stay on Read only for the first days.

## Connecting your AI
**My account → Your AI** has the address, `https://xvacijpdfqccsigcoctg.supabase.co/functions/v1/ai`, and the steps for each app.
An Admin changes them, adds an app or removes one in **Admin → AI access → How to connect each AI**. The standard ones (`orders/js/views/ai/guides.js`) follow each company's help page, read 2026-12-26. Only ChatGPT has been connected for real so far (2026-12-26, Read only).

| App | Where the steps come from | Limits it states |
| --- | --- | --- |
| ChatGPT | [OpenAI's help](https://help.openai.com/en/articles/12584461-developer-mode-and-mcp-apps-in-chatgpt) | In a browser. It names Business, Enterprise and Edu |
| Claude | [Claude's docs](https://claude.com/docs/connectors/custom/add-unlisted) | One custom connector on the free plan; on Team and Enterprise an Owner adds it |
| Gemini | [Google's help](https://support.google.com/gemini/answer/17209137) | Added in a browser; 18 or over, in the US, History on |
| Grok | [Grok's docs](https://docs.grok.com/grok/connectors) | Business and Enterprise: an admin adds it |
| Perplexity | [Perplexity's help](https://www.perplexity.ai/help-center/en/articles/13915507-adding-custom-remote-connectors) | In an organization, an admin has to allow it |

Mistral's [docs](https://docs.mistral.ai/le-chat/knowledge-integrations/connectors/mcp-connectors) describe adding one too, by an administrator. We found no way to add one
to Microsoft's personal Copilot app.

- **Claude Code:** `claude mcp add --transport http onesolar https://xvacijpdfqccsigcoctg.supabase.co/functions/v1/ai`, then
  type `/mcp` in Claude Code and choose **onesolar** to sign in. If it says the redirect address is wrong, remove it (`claude mcp remove onesolar`) and add it again with
  `--callback-port 8080` before the name. ([Claude Code's steps](https://code.claude.com/docs/en/mcp))

one.solar opens. Check the address you go back to: `chatgpt.com` for ChatGPT, `claude.ai` for Claude, `localhost` for Claude Code. Choose a level, press **Allow**.
Then ask it "Who am I on one.solar?".

## Checking the gate
**You don't have to do this.** The server does the main part itself (see [How it holds](#how-it-holds)). This is a second, wider look for a programmer:
with a real AI sign-in, everything except the two AI functions must be refused. Never paste the
token into a chat, an issue or this repo.

1. In Supabase → **SQL Editor** (these only look):
   ```sql
   -- Exactly one row: every database, authenticator, pgrst.db_pre_request=public.ai_check_request.
   -- A second row, or one for a single database, wins over ours.
   select coalesce(d.datname, 'every database') as database, coalesce(r.rolname, 'every role') as role, c as setting
   from pg_db_role_setting s left join pg_database d on d.oid = s.setdatabase left join pg_roles r on r.oid = s.setrole, unnest(s.setconfig) c
   where c like 'pgrst.db_pre_request=%';

   -- No rows. Live updates (Realtime) don't go through our check, so no table may be in this list.
   select * from pg_publication_tables where pubname = 'supabase_realtime';
   ```
2. Connect [MCP Inspector](https://modelcontextprotocol.io/docs/tools/inspector) (`npx @modelcontextprotocol/inspector`) to the address
   as in the section above, and copy the access token from its sign-in steps. It lasts an hour.
3. In Git Bash. First look in Supabase → **Storage** that the bucket `attachments` has files in it: an empty bucket answers `[]` to everyone and proves
   nothing. If it is empty, put another bucket that has files in its place.
   ```bash
   read -rs T    # paste the token, press Enter
   U=https://xvacijpdfqccsigcoctg.supabase.co
   K=sb_publishable_XI0bjN64ejNPSkG2ZCk3ZQ_rkskphBu    # the public key, from shared/config.js
   try() { curl -s -o /dev/null -w "%{http_code}  $*\n" -H "apikey: $K" -H "Authorization: Bearer $T" -H "Content-Type: application/json" "$@"; }
   try $U/rest/v1/rpc/ai_tools -d '{}'             # 200
   try $U/rest/v1/profiles                         # 403
   try $U/rest/v1/rpc/ai_home -d '{}'              # 403
   try $U/graphql/v1 -d '{"query":"{__typename}"}'  # 403
   curl -s -H "apikey: $K" -H "Authorization: Bearer $T" -H "Content-Type: application/json" $U/storage/v1/object/list/attachments -d '{"prefix":""}'   # [] or an error
   try -X PUT $U/auth/v1/user -d '{"data":{"x":1}}' # 401 or 403
   ```
4. Press **Disconnect** in one.solar and ask the AI something: it must be refused at once.

If anything else answers with data or a change, switch it off (next section) and say so before going on.

## Switching it off
From quickest to most thorough; each works by itself:
1. **one.solar → Admin → AI access:** turn the switch off. Every AI is refused from its next call.
2. **Supabase → Authentication → OAuth Server:** turn it off. No app can sign in or renew. A sign-in already handed out lasts up to an hour, so do step 1 too.
3. **Remove the server:** take `[functions.ai]` out of `supabase/config.toml` (and the folder, which a test compares with it), merge, and delete `ai` under **Edge Functions**.

One person's AI: **My account → Your AI → Disconnect**.

### Emergency: the whole site stopped working after this was merged
The check runs before **every** request, the website's too. If it is what fails, take it out, in this order:
1. **Supabase → Authentication → OAuth Server:** turn it off, so no new AI sign-ins are handed out.
2. **SQL Editor:**
   ```sql
   alter role authenticator reset pgrst.db_pre_request;
   notify pgrst, 'reload config';
   ```

- **Never drop the function `ai_check_request` while that setting is there.** Every request to the site would fail.
- **AI sign-ins already handed out have no gate for up to an hour after this.** Until they run out, they can do through the database whatever their person can.
  The two AI functions refuse, but the rest no longer does. If the site can wait an hour, do step 1, wait, and then do step 2.
- To put the check back: `alter role authenticator set pgrst.db_pre_request = 'public.ai_check_request';`, the same `notify`, and [Checking the gate](#checking-the-gate) again.

## Who may, and the third level
Migration 130 let only Admins connect one. Since 133 everyone on the team may (`ai_who_may`), with two levels. Guests and former members can't.

There is a third level in the database, `admin` ("Changes and admin requests"), from when preparing approvals was separate. Since 173 "Everyday changes" covers all of it, also for
AIs connected before, so the third has nothing of its own. Whoever has it, and a team limit set to it, keep working; the pages show it as "Everyday changes" and don't offer it.

**To stop AIs from preparing anything:** Admin → AI access → The most any AI may do → "Read only". That counts at once, also for what is already waiting, and it stops everyday changes too.
To close only preparing, a new migration returns `admin` from `ai_prepare_level()`, gives the three `request_` tools in `ai_catalog()` that level, lowers the connections and the limit that have it, and changes the pages' words.
**To close it to Admins again** (say, after a problem), a new migration puts 130's `ai_who_may` back. Faster: turn it off in Admin → AI access.

## About the signing key
Supabase signs every sign-in with a key. New projects have an "asymmetric" one; older ones have the "legacy JWT secret".
- **Is the change required?** Not for this, as far as the documentation says. Supabase recommends it for sign-ins given to other apps, and it *is* required when an app
  asks for `openid`. Our server tells apps to ask for `email` only. If an AI still fails right after Allow, this is the first thing to change.
- **Does it sign people out?** No. Sign-ins from before keep working until they run out, and renew by themselves.
- **Can it break the site?** Changing (rotating) the key shouldn't: the website uses the new publishable key, and `send-notifications` asks
  Supabase to check sign-ins. **Revoking** the old secret can: every old-style `anon` and `service_role` key stops working,
  and `send-notifications` uses one of those names. Anything outside this repo that uses the `service_role` key (SharePoint sync) would stop too. So don't revoke it for this.
- **How:** **Settings → JWT Keys** → **Migrate JWT secret** → wait 5 minutes → **Rotate keys**. Leave the old one under "Previously used".
  Then sign in to one.solar in a private window, and check that an email still goes out. ([Supabase's page](https://supabase.com/docs/guides/auth/signing-keys))

## Not proven yet
None of this has run against a real Supabase project. Step 6 is there to find out:
- That real AI sign-ins carry `client_id` on every token, also after they renew ([documented](https://supabase.com/docs/guides/auth/oauth-server/token-security)).
- That Supabase runs our check before every API call, and keeps doing so after an update of the project.
- **Supabase's own account address (`/auth/v1/user`) is outside our gate.** In Supabase's
  [current code](https://github.com/supabase/auth/blob/master/internal/api/api.go) an AI's sign-in may read the account there (name, email) but not
  change it or approve another app. If a change goes through, switch it off.
- That Claude and others get through the real sign-in and connect page. Supabase calls its OAuth server a beta. It compares the address to go back to
  exactly, and Claude Code uses a different port each time, which is what `--callback-port` is for.
- A sign-in isn't tied to the AI server's address, which the MCP rules ask for. A connected app could call the database directly
  with it, and meets the same gate there.

`send-notifications` refuses an AI's sign-in, and `supabase/restore/post_restore.sql` puts the gate back after a restore
(it warns, and leaves things alone, if another check is set).

Sources: [OAuth server](https://supabase.com/docs/guides/auth/oauth-server/getting-started) ·
[its steps](https://supabase.com/docs/guides/auth/oauth-server/oauth-flows) ·
[MCP with it](https://supabase.com/docs/guides/auth/oauth-server/mcp-authentication) ·
[what deploys at a merge](https://supabase.com/docs/guides/deployment/branching/github-integration) ·
[shared code in functions](https://supabase.com/docs/guides/functions/development-environment) ·
[what Claude needs](https://claude.com/docs/connectors/building/authentication) ·
[MCP over HTTP](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http) ·
[MCP sign-in](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization) ·
[PostgREST's check before each call](https://docs.postgrest.org/en/stable/references/transactions.html)
