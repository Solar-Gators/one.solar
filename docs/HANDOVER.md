# Accounts and handing over

What one.solar depends on, how to pass it on each year, and what to do when an account or its owner is gone.

**The rule: two people can open every account below, and at least one of them isn't graduating this year.**

This file is public, so it lists roles only. Names, renewal dates and where each password is kept belong in the README of the
private repository [`one.solar-ops`](https://github.com/Solar-Gators/one.solar-ops) (names and dates) and in the team's
password manager (passwords). Lines marked **CONFIRM** can't be checked from the code: the current maintainer answers them there,
then removes the mark here.

## The accounts

| Account | What it does | Without it |
| --- | --- | --- |
| Team's password manager | Holds every secret listed under [Handing over](#handing-over) (**CONFIRM**: which one, and who can add people) | Nobody can open the rest, or a backup |
| GitHub organization `Solar-Gators` | The code, the live site, backups (`one.solar-ops`) and the SharePoint file sync (`sharepoint-sync`) (**CONFIRM**: its two Owners) | No changes can be published. The site stays up |
| Supabase organization "UF Solar Gators", project "Orders Form" | The database, sign-ins and attached files, on the free plan (**CONFIRM**: its two Owners) | No restores or settings |
| Cloudflare, and wherever `ufsolargators.org` is bought | The address `one.ufsolargators.org` (**CONFIRM**: the company, renewal date, whose card) | When it expires, the address stops |
| Team Gmail | Sends notification emails (**CONFIRM**: also sign-up and password emails? whose phone gets its codes?) | No emails |
| Power Automate flow for Teams messages | Posts each private message as the Flow bot | No Teams messages |
| Power Automate flow for SharePoint files | Tells `sharepoint-sync` what changed (**CONFIRM**: its owner and co-owner) | Workbench's file lists stop updating |

Four things run as one person, and stop when that person leaves:
1. **Both Power Automate flows** run under the UF account of whoever built them.
2. **The nightly backup** copies files with one person's Supabase access token.
3. **The "backup failed" email** goes to whoever last edited the backup's schedule.
4. **The Supabase to GitHub link**, which updates the database, was approved with one person's GitHub account.

## Handing over

**March: choose the next maintainer.** They do [the first hour](../README.md#new-maintainer-your-first-hour) and send in one
small change while you watch.

**April: the accounts, together, in one sitting.** Tick a line once the new person has signed in themselves.
- [ ] **one.solar:** Admin → Users → give them the **Admin** role.
- [ ] **Password manager:** they can open it, and it holds the Supabase database password, `CRON_SECRET`, the backup passphrase, the
      team Gmail's password and app password, and the Power Automate `FLOW_URL`.
- [ ] **Supabase:** Organization settings → **Team** → invite them as **Owner** (a Developer can't do everything needed).
- [ ] **GitHub:** **Owner** of the organization, or at least **Admin** on `one.solar`, `one.solar-ops` and `sharepoint-sync`.
- [ ] **Supabase to GitHub link:** they open Supabase → Settings → **Integrations → GitHub**, disconnect, and reconnect it as
      themselves: repository `Solar-Gators/one.solar`, working directory `.`, **Deploy to production** on, branch `main`.
- [ ] **Backup:** they make their own token (supabase.com → Account → **Access Tokens**) and put it in `one.solar-ops` → Settings →
      Secrets and variables → Actions → `SUPABASE_ACCESS_TOKEN`. They change the minute in the `cron` line of
      `nightly-backup.yml`, so the failure email comes to them. Then Actions → **Nightly backup** → **Run workflow** goes green.
- [ ] **Backup passphrase:** they open last night's backup with it ([RECOVERY.md](RECOVERY.md#restoring), step 1).
- [ ] **Power Automate:** each flow → **Share** → add them as co-owner. They sign in to its connections, then send themselves a
      test from Admin → one.solar → Notifications and see it arrive in Teams: the log can't tell you. Microsoft can switch off a
      flow nobody used over the summer.
- [ ] **Team Gmail:** they can sign in, and the phone that gets its codes is changed.
- [ ] **Cloudflare and the domain:** they can sign in; the renewal date and card are checked.

**May to August: the team.** Admin → one.solar → Team & season → **Open New season**: seven steps for people, orders, roles, work
and money ([orders.md](orders.md#starting-a-new-season)). Its last step ticks off four accounts; the list above is the full one.
Then fix approval rules that name someone who left (Orders → Settings → Approval rules). A rule whose people are all gone
falls back to "any Chief Engineer".

**Last: the old maintainer steps down**, once every box is ticked. Remove their Admin role, then Supabase, then GitHub. The next
morning, check that the nightly backup is green.

## If an account is lost

**The address stops working.** The data is safe.
1. Renew the domain, or fix its record in Cloudflare: `one`, type CNAME, to `solar-gators.github.io`, **DNS only**.
2. If that can't be done today: GitHub → `one.solar` → Settings → Pages → Custom domain → **Remove**. The site then answers at
   `https://solar-gators.github.io/one.solar/`.
3. Supabase → Authentication → URL Configuration: make that the Site URL, and add it with `**` at the end to Redirect URLs.
   Otherwise the links in sign-up and password emails lead nowhere.
4. Admin → one.solar → Notifications → Website address: the same, ending in `/one.solar/orders/`. Then tell the team.

**The team Gmail is locked or gone.** People who are signed in keep working. If sign-up and password emails use it too, new people
can't confirm their address and nobody can reset a password.
1. Make a new team account and app password ([MAINTAINING.md](MAINTAINING.md#2a-email-with-gmail)).
2. Put it in both places: Supabase → Edge Functions → Secrets (`SMTP_USER`, `SMTP_PASS`), and Supabase → Authentication →
   Emails → SMTP Settings.
3. Test both: Admin → Notifications → **Send me a test email**, then **Forgot password?** on the sign-in page.

**The only Supabase Owner is gone.** The site keeps running, but nobody can fix or restore it. Ask them to sign in once and
invite two Owners. If you can't reach them, write to Supabase support from a team address, and save a copy of last night's
backup: with the passphrase it can start a new project ([RECOVERY.md](RECOVERY.md)).

**The only GitHub Owner is gone.** The site stays up, and people who can write can still send in changes. Ask them to add two
Owners; otherwise write to GitHub support.

**Nobody is Admin on one.solar any more.** A Supabase Owner runs the short SQL in
[MAINTAINING.md → Make yourself the first Admin](MAINTAINING.md#4-make-yourself-the-first-admin).
