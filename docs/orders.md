# one.solar · Orders

**https://one.ufsolargators.org/orders/** · part of **[one.solar](https://one.ufsolargators.org/)**, the home screen for every Solar Gators app

The Solar Gators purchasing website. It replaces the shared Excel order sheet. Members request parts, a Chief Engineer approves them, and the Treasurer orders them and tracks delivery. Every step is recorded, so anyone on the team can see where an order stands and what was bought in past seasons.

It works on phones and laptops. Sign in with your **@ufl.edu** email.

**one.solar:** this site's accounts are the one.solar accounts, and its sign-in page is the one every app uses.
The logo at the top left goes to the one.solar home screen; **Home** in the menu is Orders' own dashboard.
Other apps send people here to sign in with `?next=/one.solar/…` and get them back afterwards (only paths on this
site are followed). The code is in [`orders/`](../orders) of the [one.solar](https://github.com/Solar-Gators/one.solar) repo.

---

## How an order moves through the system

```
 Member                 Chief Engineer                  Treasurer
 ──────                 ──────────────                  ─────────
 Draft ──► Submitted ──► Approved ─────────────────────► Ordered ──► Received
               │    ├──► Changes Requested ─► (member edits and resubmits)
               │    └──► Rejected
```

| Status | What it means | Who acts next |
| --- | --- | --- |
| **Draft** | Saved but not sent. Only the person who created it can see the Edit button. | The requester |
| **Submitted** | Waiting for approval. Shows up in **Queue → To approve**. | A Chief Engineer, or whoever the approval rules name |
| **Changes Requested** | The Chief Engineer asked for changes. Their comment shows at the top of the request. | The requester edits and resubmits |
| **Rejected** | Won't be ordered. The Chief Engineer's comment explains why. | — |
| **Approved** | Ready to buy. Shows up in **Queue → To order & deliveries**. | The Treasurer |
| **Ordered** | Purchased, with the order date and ticket / department order number. | The Treasurer, when it arrives |
| **Received** | Delivered. | — |

Every request gets an ID like **SG-001**. Numbering restarts each season with the year, e.g. **SG27-001** in 2027-28. Its page shows a **History** of who created, approved, ordered, received, and re-priced it, with dates and comments.

---

## Who can do what

A person can have **more than one role** (e.g. Treasurer + Admin), and gets everything those roles allow. These are the defaults:

| | Member | Chief Engineer | Treasurer | Admin |
| --- | :-: | :-: | :-: | :-: |
| Submit requests and edit your own drafts | ✓ | ✓ | ✓ | ✓ |
| See every request, search the Archive, export to Excel | ✓ | ✓ | ✓ | ✓ |
| See the Approvals and Treasurer queues | | ✓ | ✓ | ✓ |
| Approve, reject, or request changes | | ✓ | | ✓ |
| Mark requests **Ordered** and **Received**, adjust prices and shipping | | | ✓ | ✓ |
| Edit the form, dropdowns, and team settings | | ✓ | ✓ | ✓ |
| Start a new season, import spreadsheets | | ✓ | ✓ | ✓ |
| Customize lists (columns, filters, sorting) and appearance (labels, colors) | | | | ✓ |
| Give people roles (except Admin), deactivate people who left | | ✓ | ✓ | ✓ |
| Make someone an Admin; create roles and change what they can do | | | | ✓ |
| Approval rules, budgets, email / Teams notifications | | | | ✓ |
| See the Finances tab | | ✓ | ✓ | ✓ |
| Edit the Finances tab (sheets, columns, rows) | | | ✓ | ✓ |

All of this can be changed in **Admin → one.solar → Roles & permissions**, and you can add roles of your own (e.g. "Subsystem Lead", "Faculty Advisor"). Each person only sees the top-bar items their roles use: a Member sees **Requests** and the **+ New request** button; leads also get **Queue**; the Treasurer **Finances**; the Business Coordinator **Sponsors**; Admins **Admin**. On the other role's part of the Queue the page is marked **view only**.

---

## Using the site

### Requesting parts (everyone)
1. Click **+ New request** (top right, on every page). It starts with your subsystem when you are in exactly one; change it if the request is for another.
2. Fill in the request details: title, subsystem, needed-by date, priority, and why you need the items.
3. Enter the **vendor** once, then add one row per item: name, link, quantity and unit price. Enter **shipping once for the whole order** (under the items), the way the vendor charges it. Totals update as you type. (Leads can switch to per-item shipping in Orders → Settings → Dropdowns & rules.)
   - **Same for every item:** you still add a row for every item, but you can tick a field (the link, quantity, unit price, or any other required item field) to type it once for all rows, e.g. one shared Digi-Key or McMaster-Carr cart link.
   - **One vendor per request:** each request is a single purchase. Buying from McMaster-Carr and Amazon? Submit two requests. (Leads can turn this rule off in Orders → Settings → Dropdowns & rules.)
   - **Already have it?** When an item's part number, link or name is exactly the same as something on the shelf, or in another request that's open or was ordered in the last 90 days, a line under it says so ("12 on the shelf in Cabinet A", "SG27-041 has this too, ordered 3 days ago"). It never stops you. Whoever approves or orders the request sees the same line. Drafts are never mentioned, and the shelf only to people who can open Inventory.
   - **How long it takes:** under the vendor, the usual days from ordered to received, once three of its orders have been received (the middle one of the last 20). If your needed-by date is sooner, it says so.
4. Click **Submit Request**, or **Save Draft** to finish later. Pressing Enter moves to the next box (and adds an item from the last one); it never submits. If something's missing, the box is outlined in red. Leaving the page with unsaved changes asks first.

If the Chief Engineer requests changes, the request appears at the top of **Requests** under **Needs your action** (the Requests tab shows a count), with their comment. Click **Edit request**, fix it, and resubmit; the History then lists exactly what you changed.

**Picking a vendor:** press the empty vendor box for the shops used most, or type and pick one (arrow keys, Enter). Tab keeps what you typed, so a new shop is as quick as before. Pasting a product link of a shop the team knows fills in an empty vendor, with **Undo**.

**Typo after submitting?** Open the request and press **⋯ → Fix wording** (beside its title). You can fix the title, the justification, other text answers, and item names and notes, at any point after submitting. Nothing that changes the order can be changed this way (vendor, links, part numbers, quantities, prices, dropdowns, dates), and neither can a field an approval rule or budget looks at. Every fix is listed in the request's History. Chief Engineers and the Treasurer can fix wording too.

**Picked it up yourself?** If you collect your package from the receiving room, open the request. Under **Is it here?** say where it is now (e.g. "MAE receiving room"; this is required) and press **All of it is here**. Only some came? Press the circle in front of each item that did: it's saved at once, and pressing it again takes it back. The day is today; to change it, press the date under the item. The card is highlighted from 3 days before the date you need it.

**Already paid for it yourself?** On **New request**, press **Ask to be paid back**, the small line at the end of Request details. (Pressed it by mistake? **Go back to a normal request** is at the top of the form.) Say when you paid (a link, a part number, a priority and a needed-by date aren't asked for) and add a picture of the receipt: a photo, a screenshot or a PDF. It can be saved as a draft without one, but not submitted. It's approved like any request and counts in the budget once, from its approval. Nothing is ordered or received: it says **To be paid back** until the Treasurer marks it handed in, then **With the department** since that day (197), and **Paid back** once the department has paid you, which your Inbox says. The Treasurer marks it in **Finances → Purchases → Owed to people** (or on the request), with the day it was paid and an Undo. That changes no total. One still owed when a season ends stays on that list until it's done.

**Bought something at a competition? (172)** While the Treasurer has a competition open, **+ Create → I bought something** is there for everyone on the team, and during the trip there is a line for it on Today. The rest of the year neither shows. It's made for a phone at the track:
- Take a photo of the receipt, type the amount and what it was, pick a kind, say whether you paid or the **team card** did, and press **Add it**. The shop and another day are optional. In a hurry? A photo alone is enough: it says **How much?** until you add the amount, and isn't counted before.
- **No signal?** It's kept on your phone, with its photo, and says **Not sent yet**. It goes by itself when the page is open and there is a connection again; Today reminds you. If it's something other than the connection, it says what, and the next try waits longer each time (30 seconds up to 5 minutes). **Try again** sends it at once. Sent twice, it's still one purchase. What you typed and didn't add yet is kept as well. Signing out asks first while something isn't sent: after that nothing of it is left on the device.
- Under the form is what you bought, what you are owed and what's missing. It says who to ask: the Treasurer, who gets the department to pay you back, which takes a while. Press one to change it, add a receipt or delete it (with Undo), until you are paid back. Every change is in its History.
- Nobody has to approve it, until the amount the Treasurer set for the trip is used up. Then it says **Waiting for approval**, and Chief Engineers and the Treasurer find it with the other requests. You are paid back once its receipt is there.
- **Changing it after somebody approved it:** the shop, the day, a receipt or a smaller amount is fine. Anything else (what it was, the kind, a higher amount) is approved again. From the team card to your own money always asks, and one that was sent back always goes back to them.
- Once you're paid back it stays as it is, its receipt too. It always stays with whoever bought it, also when they hand over their role, and it's deleted only here, not with **Withdraw**.
- You only see your own purchases. What others spent and the budget are for people who see Finances.

**Order again:** buying the same things as an earlier request (yours or anyone's)? Open it and press **⋯ → Order again** beside its title. A new request opens with the same vendor, subsystem, items, prices and shipping; add the needed-by date and why, check the prices and quantities, and submit. The original isn't changed.

**Large orders from a parts list:** on New request, click **Import items from Excel…**. Choose an .xlsx or .csv file, or paste cells copied from Excel or Google Sheets. Only a part name or part number is needed (quantity is 1 when blank; a "Total" column works as the price too). Check which column is which, look at the preview, and import; then fill in anything else on the form. **Download a template** in the same window gives a sheet with the right columns.
  - **No prices?** Lists from Altium and SolidWorks don't have any. The parts come in with the price blank and marked **needs a price**; the request can't be submitted until each one is filled in. A price of $0 counts as blank (type 0 on the form if it really is free). Until then the total on the form and on the draft reads like `$120.00 so far, 3 prices missing`.
  - **Altium:** `Comment` and `Description` together make the name, the designators are counted when there's no quantity (`R1, R2, R5` is 3), and parts marked DNP, DNI or "do not fit" start without a tick. Tick a part to order it, or untick one you don't need.
  - **How many boards or assemblies?** multiplies every quantity. Leave it at 1 if the list already counts them all.
  - **Digi-Key, Mouser and McMaster-Carr:** their own part number is kept as the part number, the maker's goes in the notes, and the vendor is filled in. Check it.
  - Repeated column titles, headings, rows with no name or number, and total / shipping lines are left out and listed.
  - A list with several vendors can be split: this form gets one vendor's items and the others are saved as separate drafts with the same details. Or import just one vendor's items.
  - The file is attached to the request when it's saved.
  - Over 15 items, the form shows one line per item: click one to fill it in, or **Open the next one that needs details**.
  - Prices can be in any common format: `$24.90`, `US$24.90`, `24.90 USD`, European `1.234,50`, and sub-cent prices like `$0.012` (kept to 4 decimals). CSVs separated by `;` work too. A link column pulls the first URL out of its text.
  - Adding to a request that already has a vendor: items from other vendors can be saved as their own drafts (with the same details) instead of mixing vendors.

On a request's page, more than 20 items are folded to the first 15 with **Show all N items**; **Fix wording** folds the item names under a header and, over 10 items, adds a box to find one.

On a wide screen the card beside the form keeps the total in view, with who approves it (the approval rules, for what you typed so far) and who buys it, and **Submit Request**. On a phone, and with more than 15 items, it is one line at the bottom.

Left before saving? A new request you didn't save or submit is kept on that device for 30 days: open **New request** again to carry on, or **Start over**.

Changed your mind? Open a submitted request and click **Withdraw request** to turn it back into a draft. Drafts and requests sent back for changes can be deleted. Approved already? Open **Don't need it any more? Cancel it** on your request and say why (179). Whoever approved it and the Treasurer are told, and it stops counting toward the budget; only the Treasurer can put it back. This works for requests of this season until the Treasurer sends them to the department. After that the page says whom to ask instead, and once it's ordered it's too late.

**Sent back with a question?** On the request, write under **Your answer** and press **Answer and send again** (179). Nothing else on the request changes. If whoever approves asked something new in the meantime, the page shows that first and keeps what you typed. Your answer is a comment that whoever asked hears about, and it stands under the question at the top until somebody decides. If something has to change, use **Edit request** as before. A draft is seen only by its requester and by the people who approve or place orders.

**Watchers:** anyone can click **Watch** on a request to get an email / Teams message whenever its status changes (submitted, approved, sent back, rejected, ordered, received). The requester and leads can also add other people, e.g. a subsystem lead or a teammate waiting on the part. On **Requests**, the "Requests I watch" filter lists them.

**Files & links:** a request's page has a small **📎 Attach a quote, receipt or spec sheet** line (the requester and leads can add; everyone can open them). The same panel is on sponsor cards (logos, agreements, the packet you sent) and on Finances rows (the 📎 next to each row number, for receipts and invoices). Files are private to people who can see that page, up to 10 MB each (PDF, images, Office files, text, zip); for anything bigger or shared, paste a link (Google Drive, OneDrive, Canva). Don't upload W-9s, tax IDs or bank details. Renewing a sponsor card keeps its files.

### Approving (Chief Engineer)
- **Queue → To approve** puts the one that is late, or needed soonest, on top as **Start here**. The others are rows: what is bought and from whom, who asked, the date, the total and **Review**, which opens the request beside the list. **Sort by** changes the order of the rows. The number on **Queue**, the Inbox and Today count only the requests you can decide.
- Open a request. At the top is one box with the reason, the items (the first three; **All 15 items** goes to the whole list), what is left in the budget after it (for people who see Finances; point at the bar for the amounts), and **Approve**, **Request changes** and **Reject**. Changes and rejections need a comment so the requester knows why. Who else can approve it is under **Properties**.
- After a decision the message at the bottom has the next request waiting on you, e.g. **Next: Brake pads, $84** (3 left). Press it to open that one. There is no "approve all": each request is looked at. **Undo** is there for 10 seconds (see "Undo after Approve and Mark as Ordered").
- When approval rules send some requests to specific people, To approve splits into **Waiting on you** and **Waiting on someone else**, which says who has each one.
- **It changed while you were reading it (119):** if the requester changed the request after you opened it, your decision isn't saved. The page shows the new version with what changed (the total, the items) at the top, and you decide again. Your comment is kept.
- The review box says who has to approve (e.g. "all of: Griffin ✓, Cara") and, if budgets are set up, how much of the budget is used and what approving would bring it to. (An approver who can't see Finances only reads by how much it would go over.)

### Ordering and delivery (Treasurer)
- **Queue → To order & deliveries** is the one list to work from. Every order is in the list of what it waits for: **Ready to order**, **To submit**, **With the department**, **On the way**, and **Owed to people** (bought with their own money). Each row has one button for its next step: Mark sent, Mark approved, Open to order, Received, Mark handed in, Mark paid back, with an Undo; any other step is picked on the request. They are from every season: an order from last season is still on its way. A heading says how many are from earlier seasons, because Finances and Requests show one season at a time. For the Treasurer, **Queue** opens here; "on the way" on Today or in the Inbox opens it at that list, and `#/treasurer?show=owed` at who is owed.
- **The number** in the menu, on Home and in the Inbox is what the Treasurer can do now: to submit, and ready to order. "6 requests to order, 1 already sent": the one waits for the department. People to pay back aren't in it. The lists and the number follow the steps as they are set up in Finances: an order is ready when no step is left before Ordered. An AI somebody connected is told the same number. (`waitsFor()` in `shared/open-requests.js`, `orders_to_do()` in the database)
- **Who sees what:** steps, notes and Owed to people are only for people who see Finances; marking somebody paid back needs **Edit finances**. Somebody who orders without seeing Finances has every approved request under Ready to order. Purchases added in Finances are here too, until they arrived, for people who edit Finances; their name opens them there.
- **Order first:** of what is ready, the one needed soonest is on top, with **Open to order**. A row under To submit says how many days ago it was approved, in amber after 7 days.
- **With the department (197):** the day an order is marked sent is kept, and the day receipts are marked handed in. The row, Finances and the order's page say since when, in amber after the days set in **Finances → ⋯ → Purchasing steps** (7). **Copy a reminder** then copies a message about every order that is late; its words are set in the same place ({days} and {list} are filled in). What was sent before this says no day. Handing in changes no total, and somebody can be marked paid back without it. Something ordered too long ago has its days in red.
- **Needed by:** the lists show the date the requester gave, with "5 days late" in red once it has passed and "in 3 days" in amber from 3 days before. They start with the soonest; **Sort by** changes that. The buttons under the title leave one list, or what is **Late or needed soon** (within 3 days); press it again for everything.
- **Mark as Ordered:** record the order date, ticket / department order number (required unless turned off in Orders → Settings → Dropdowns & rules), and any notes.
- **Purchasing step:** while a request waits to be ordered, set where it is with MAE / ECE purchasing (Request sent, Dept approved, or a step of your own) with the button of its row in the Queue (**⋯ → Mark all sent**, at the first heading, does all of To submit at once), or any step from the request's **Place order** box. It's the same step as on Finances. (Needs `025_treasurer_tools.sql`.)
- **Cancel instead:** not ordering it after all (found spares, out of stock, plans changed), or the order fell through after it was ordered? On the request, open **Not ordering it after all?** (or **Order fell through? Cancel it**), say why, and **Cancel this request**. Choosing **Cancelled…** in a line's step on Finances does the same. The requester gets a message with the reason; it leaves the queue, stops counting toward the budget, and shows as Cancelled on Finances. Before you confirm, it says how much was refunded already (to people who see Finances) and which items are already here: to keep counting those, use **Edit items** to take off what isn't coming, instead of cancelling (144). **Put it back** undoes it, back to To order or On the way, without messaging anyone. (Needs `024_cancel_approved.sql`; after ordering, `025`.)
- **Items arriving:** while it's ordered, press the circle in front of each item that came; press it again if it didn't. Another day, or a note ("1 bag short")? Set them under **More** first. The request shows "2 of 5 arrived", and so does On the way. The requester can press them too. People who put things in Inventory say what came in that window instead, so their circles only show. (Needs `025`.) If some were received in Inventory and the rest isn't coming, lower the quantity to what arrived with **Edit items** (or remove what never came): the item counts as arrived, and the request becomes Received if nothing else is on its way.
- **Delete a request:** for duplicates and requests made by mistake, **⋯ → Delete this request…** beside its title, say why. It disappears for everyone and goes to **Recently deleted** (in the Inbox), with who deleted it and why. Whoever may delete one can put it back there for 90 days, with its items, approvals, history, comments and files. If its competition, subsystem, budget category or Inventory part was deleted since, it comes back without that and says so. What counts in a season that has ended can't be deleted or put back, so that season's numbers stay. (`192`)
- **Treasurer notes:** your own notes, only for people who see Finances: on the request page (**Treasurer notes**), on each Finances line, and per budget category (**Notes** on the Budget tab). A request's note is the same one everywhere; in To order and On the way a small mark says there is one, point at it to read it.
- **Tick several** rows, in any of the lists, to take them a step further together: the bar at the bottom has **Mark 3 sent**, **Order 3 in one checkout…** or **Mark 3 received…** (one place and day for all; items that go into Inventory are received one order at a time). Tab and Space tick too, and Shift with a click ticks everything in between.
- **Marked as ordered by mistake?** **Undo** is in the message for 10 seconds, beside the next one to order. See "Undo after Approve and Mark as Ordered" below.
- **Order several at once:** bought a few approved requests in one checkout? Open **⋯ → Bought several in one checkout…** at the first heading, tick them (grouped by vendor; the box beside a vendor's name ticks all of theirs), compare the total of what's picked with the checkout, and enter the date and ticket number once.
- **Late deliveries:** On the way shows how long each order has been out, and highlights anything over 14 days.
- **When a warning shows (192):** how many days before a date turns amber, and after how many an order is late: Orders → Settings → Dropdowns & rules. The others are in their own apps: a nearly used up budget in Finances → Edit budgets → Budget settings, "Low soon" in Inventory → Setup → Settings, "Update missing" under ⋯ on Spaces, "No subsystem yet" under ⋯ in People, and when an Admin hears that something stopped under Admin → Notifications. **Use the standard one** goes back. In code: `shared/limits.js` and `limit_rules()`.
- **All of it is here:** under **Is it here?** on the request, say **where it is now** (required, e.g. "in our office") and press the button. It marks the request Received, and every item not marked yet. The requester gets a message that says where. The day (today, unless you change it) and a note are under **More**. Requesters who pick up their own package can do this themselves. **Undo received** puts it back to Ordered; items marked one by one stay arrived.
- **Budgets:** the Treasurer sets them on the **Budget** tab of **Finances**: budgets go by a request's **Budget line**; type an amount for each category. The tab shows each budget, what's spent, what's in the pipeline, and what's left. Optionally (**Budget settings**), approving over budget needs a written reason, which is kept in the request's History. To order & deliveries has a small card for each budget that is over or nearly used up. The request and Home show people who see Finances what a request leaves in its budget: the amount, over a bar with what's used and this one's part. The request form shows them the same only when the request goes over (that doesn't stop anyone from submitting).
  - **Categories inside categories (058):** ＋ on a category adds one under it, ⤷ puts a category under another, any depth (Electrical → BMS → Cells). **Start from divisions & subsystems** adds each CE division with its subsystems under it. A category's spent and pipeline include everything under it; under its name the tab shows what its sub-budgets add up to ("$300 not given out", or in red, "$100 more than its budget"). Approving checks the request's category and every category above it with a budget. With "Approving over budget needs a written reason" on, sub-budgets also can't add up to more than their parent's.
  - **Move money… (058):** moves budget from one category to another (or into a new one); both change, and so do the budgets above them, so the team's total stays the same (095). Moving to a category under it hands out what isn't given out yet. **Money moves** keeps who, when, how much and why.
  - **Two people at once (095):** if someone else changed the budgets while your page was open, your change isn't saved over theirs: you see theirs first, then make yours again.
- **Copy buttons:** every value on a request has a small copy icon (item name, vendor, link, part #, quantity, prices, request ID, total), for pasting into purchasing forms. **Copy all items** copies the whole item list as a table that pastes straight into Excel or Google Sheets.
- **Edit costs:** if a price or shipping cost turns out different from what was requested, open the request and click **Edit costs**. This works on Approved, Ordered, and Received requests. Change any item's unit price or the order's shipping, and add a reason (needed when the change goes past a budget that blocks). The new total is previewed before saving. Every change is logged in the request's History (who, when, old → new, and why), and the item list is tagged **Costs adjusted**.

### Undo after Approve and Mark as Ordered

- **Who:** only the person who just did it. Nobody else, not an Admin either. Somebody whose right to order was taken away in between can't.
- **How long:** 10 seconds. **Admin → Notifications → Undo after Approve and Mark as Ordered** changes it (0 to 60; 0: no Undo, and the messages go at once). The database counts 5 seconds more, so a click at the last moment still arrives.
- **Not any more** once anything else happened to the request: ordered, received, paid back, cancelled, its items, costs, wording or purchasing step changed, or a second approver said yes. Comments and files don't matter.
- **What goes back:** the status, the order's number, day and note, the lines in the history and the amounts in the budget, as if it never happened. Nobody is told.
- **The messages wait** for that time: email, Teams and push (`send_after` in `notification_outbox`, as "needs your approval" has always waited) and the line in the Inbox (`os_notices.created_at` is when it counts from, and nobody can read it before). Undone, they are cancelled. Otherwise they go by themselves, also when the page was closed: at the next run of the sender, within a few minutes.
- **Approved or ordered through their own AI** and confirmed on the website: the same wait and the same Undo.
- The message with **Undo** stays when you go on to another page, for the rest of its time. It says which request it is about.
- Request changes, Reject and Cancel have no Undo, and their messages go at once.

### Finances (Treasurer)
**Finances** (its own app, `/one.solar/finances/`, from the one.solar home screen) follows the Treasurer's own spreadsheet, so it can replace it. Money and donated parts are kept apart: a source or sponsor card whose type is **In-kind** or **Discount** is shown on its own and never counts as cash (Sponsors shows it the same way, under Donated parts). It has three tabs. **Funding** is the money coming in, **Budget** what's left, **Purchases** what was bought (what each one needs next is in the Queue). Someone who edits Finances starts on Purchases, someone who only looks starts on Budget; a reload stays where you were. Every place has its own address (`#/finances/funding`, `/sources`, `/budget`, `/budget/Mechanical`, `/edit-budgets`, `/purchases`), so links and the browser's Back work; the old Overview, Cash flow and Notes addresses open Funding. A number on a tab is always something to look at: **1 late**, **2 over** (phones show just the number).
- **Funding:** what's still to come with a bar of what's in, what's on hand now, what's left over (or short) at the end, and a line for each source that's late: a bar of what came in and what hasn't, how much is to come and how many days late (click it to open the source). Then a picture of the money: each source on the left, through the season's money, to the categories it was spent on (in the colours they have on Budget, with the same **Show subcategories**) and what's left. **Whole season** (how it opens) puts everything expected next to every budget, so **Left over** is what remains once it's all in and every budget is spent; **So far** shows only what was spent. The paler, dashed bands are expected and not in yet, or budgeted and not spent yet. If more is planned than is expected (or, so far, more was spent than came in), that part of the middle is red. Point at a band (or go to it with Tab, or tap it) for what isn't beside it: how much of the budget is spent and still free, orders waiting to be bought, when the rest is expected; click a category for its page, **Left over** (or **Left**) for how it's worked out, and a source for its own page: what's in, what's still to come and when, its payments, the sponsors that count toward it, its notes, and **+ Money in** and **Edit**. That page can be shared as a link. On a phone the picture is turned, with the sources above. Under it, money in, out and expected for each month, August to July: pick a month for its numbers, where its money came from and its purchases. Money without a date is said under the chart, and money dated outside those months counts in the first or last one. The season's **notes** are at the bottom.
  - **Edit funding** (or **See sources**, for people who only look) is the table behind it, a line for each source: what's in, what's still to come and when. The Sponsors board's received cards add themselves. **+ Money in**, on its line or at the top right of Funding, records a payment with its day and a note (needs `104_fund_payments.sql`); click the payments to see them, × takes one off, with Undo. **⋯ → Edit** has what came in before payments were listed, and its date.
- **Budget:** what's left, with a pie of the budget (or of what's spent) beside the numbers for each category: budget, spent (ordered, received or paid), approved but not ordered, and left. The bar shows how much is used, with a mark for how much of the season has gone. The six biggest budgets have a colour, the rest are grey (click the grey slice to split it up). **Show subcategories** adds an outer ring and a line for each. Purchases added by hand count too, including in the approver's over-budget warning; cancelled ones don't.
  - **Click a slice or a category** for its own page: what's left, its subcategories, and every purchase in it, which add up to the same number. The page can be shared as a link. **Edit budget**, **Move money…** and rename or delete (under **⋯**) are there for people who set budgets; people who only look can start a request for that category.
  - **Edit budgets** opens the table: type an amount and it saves, add categories, drag to reorder, rename or combine (type an existing name; budgets add up), and delete (its purchases move to the category you pick). Renaming, combining and deleting move this season's purchases, requests included; seasons that ended keep the names they had (138). (Needs `021_budget_categories.sql`; `023_rename_category_fix.sql` makes renaming also move requests whose category was changed by hand.)
- **Budget amounts are for people who see Finances (125):** the budget, what's used and what's left are only shown to people with **See finances** or **Edit finances** (by default Admin, Treasurer, Chief Engineer and Project Coordinator). The database adds them up in one place, the Treasurer's own purchases included, so the request form, the approval page, Home, the Queue and the over-budget check all agree. Nobody else is told anything about budgets, not even that a request goes over (136): from "over by" and a very big price, anyone could work the budget out. The one exception: with **Approving over budget needs a written reason** on, an approver without Finances is told "This goes over its budget." when they approve, because they have to write the reason. The database doesn't send them the amounts either (settings, their history, earlier seasons' budgets, money moves, messages). Someone who may edit approval rules without Finances can still save them; the budgets stay as they were. Changing or copying budgets needs Finances too.
- **Budgets are per season** (097). Starting a new season files the old budgets away and keeps the categories without amounts; **Copy 2026-2027's amounts** under Edit budgets fills in the ones not set yet. An earlier season (the season button beside the title) shows its own budgets. Seasons that ended before 097 have none kept. From 80% used, a budget is marked on the Budget tab, for the approver, and on **To order**.
- **Purchases:** the ledger. Every request shows up here once it's approved, plus anything bought outside the site: **+ Add a purchase** in the top bar (a PayPal invoice, a quote over the phone) asks for what, how much and when, and if you like a category, vendor, who it's for and the receipt. Tick **Already paid** and it goes straight to Paid instead of To submit.
  - It is the record of the money, newest first, by month, with each one's status. What is to do about them is in Orders → Queue, for purchases added here too: **3 to do in the Queue** opens it, for people who have the Queue. The next step is also in a purchase's panel, and for several ticked at once. On a request, Ordered and Received are marked on the request, which records the date and order number and tells the requester.
  - The **purchasing steps** are To submit → Request sent (to MAE / ECE purchasing) → Dept approved → Ordered → Received, or Cancelled. Purchases added on Finances can also be **Paid**: a payment with nothing to order (a debt, a reimbursement); it counts as spent (needs `022_paid_status.sql`).
  - **Click a purchase** for everything about it: how far along it is, what's left in its category, vendor, who it's for (a subsystem or a whole division), order #, notes, files, refund and delete. Drop a file on the panel to attach it. The panel is only there while a purchase is picked; on smaller screens it slides over the list, and Esc closes it.
  - **Tick several** to change them together. The box in a group's heading ticks every line shown under it (never the filtered-out ones), and Shift with a click ticks everything in between. Then change the next step (when they share one), the category, who they're for, or one receipt for all of them. It's all or nothing, with the same checks as one at a time, and **Undo** puts them back. What can't be changed that way is left out, and the page says which. (Needs `137_finance_purchases.sql`.)
  - **Three steps** on top show the money moving: **to submit**, **on the way** and **done**, each with its amount, its count and the longest wait. Press one for its list, with every other filter off; press it again for all of them. **View → Step** has the other lists, like **With the department**, **Ready to order** and **Owed to people**. In a season that's over there are no steps, but small buttons for **Owed to people** and **Never bought**. (`orders/js/views/financePurchases.js`)
  - **⋯ → Edit purchase steps…** renames them to match your legend (e.g. "Approved", "MAE ordered"), changes their colors, reorders or hides them, or adds your own. A new step counts either as in the pipeline (before ordering; requests can be set to it) or as spent (for purchases added here). Removing one moves its purchases back to To submit (or Paid). (Needs `025_treasurer_tools.sql`.)
  - **Who sees these steps in Orders** (in the same dialog): only Finances people (the default), also the requester and the request's watchers, or everyone on the team. They then see the step next to "Approved" in request lists, on the request page and on Home (e.g. "Approved · Request sent"), until it's ordered. Notes and categories stay in Finances. With requesters allowed, Admin → Notifications → **Purchasing step changed** can message them when the step moves. Ordered / Received / Cancelled show Orders' own name for them when it's different. (Needs `049_steps_in_orders.sql`.)
  - A request's description, cost, category and order # come from the request; Ordered and Received are marked on the request itself.
  - The Treasurer can change a request's **Category** to count it toward another budget (e.g. older orders that answered Subsystem, after budgets switched to Cost center). Clear the box to go back to what the request says. The approver's over-budget check uses the same category. (Needs `020_ledger_category.sql`.)
  - **View → Category** includes everything under the category; **Month** shows one month. **Record a refund…** in the panel adds a line of its own with a minus amount, so the budget gets it back. It suggests what is left after earlier refunds and doesn't take more than that; the panel shows **Refunded so far**, and the button is gone once all of it came back (delete a refund that was wrong). The line knows its order (144): if that order is cancelled or deleted later, the refund stops counting with it, so the money is given back once; putting the order back counts both again. An older refund is matched by the number right after "Refund: " in its text; one written another way, or under **Late money or refund**, by the order's number when it names exactly one. Other minus lines that mention an order are left alone. A plus line added by hand to correct a double refund now counts too much: delete it.
- **Colors of categories:** a budget category that is a division, or named like one ("Aero-Structures" is Aerostructures: hyphens, spaces, capitals, "&" or "and" and a last s don't matter), has the color that division has on the CE Scope Map. One named like a subsystem has a shade of its division's color, unless the division is a category too. The biggest of the rest get the colors that are left: six have one, the others are gray. A category has the same color in the cash flow, the pie, the list and in earlier seasons; this season's budgets decide it. Green and red are never a category: they mean money in and over budget. Every slice has the same thin gap around it, and no color has an edge of its own. (`orders/js/financeColors.js`)
- **⋯ → Download the season (.xlsx)** gives the season back as a workbook (purchases in the legend colors, budget, funding, notes).
- **⋯ → Download old custom sheets (.xlsx)** is there for people who edit Finances when something was saved in the free-form sheets Finances used to have. They aren't shown any more; the download has every sheet with its calculated columns worked out, and the files attached to rows (those links work for an hour).
- In the download, cancelled purchases are on a **Cancelled** sheet of their own; Purchases has the vendor, who asked, and a total.
- **Download .xlsx** on Sponsors: the sponsors shown (season, car and search apply), with stage, amount, lead, contacts and dates.
- **Earlier seasons (138):** the button beside the title lists every season with what was spent and what was left over. An earlier season has its own address (`#/finances/2026-2027/budget`), so a reload, Back and a link stay in it; Finances itself always opens on this season.
  - **The warning:** every page and panel of a season that ended says "You're looking at 2026-2027, which has ended.", with the way back to this season. The download and a printed page say its season too.
  - **How it ended:** budget, spent, came in and left over on top, as on the day it ended, and under them what came since. Nothing in it can be changed: the database refuses it, also for the Treasurer.
  - **+ Late money or refund** at the top right (Edit finances) is the one way in: money that came in after all, a refund (one that names an order takes no more than what is left of it), or a late bill. It counts in the season it belongs to, and can be added to this season's "Left over from 2026-2027" in the same step. The left-over amount is then in two seasons on purpose, so never add seasons up. A mistake is taken off again on the same page.
  - **Compare:** Budget → **Compare with 2026-2027** puts two seasons side by side, spent and came in on top, then each category: spent by the same day, all of that season, and both budgets. A category that was renamed since is matched, new and dropped ones say so, and purchases without a date only count in the whole season. With more than one earlier season you can pick which.
  - A season that ended before 138 has no copy from that day; it shows its records as they are, and can't be changed either.

- **Cells save as you leave them.** Enter moves down a row (and adds one at the bottom); Tab moves right.
- **Add ordered requests:** adds a row for every Ordered or Received request not yet in the sheet, filling the columns you linked to a request detail (ID, title, vendor, total, ticket #, order date, Cost center…).
- **Search, sort** (click a heading; **Keep this order** saves it), **Download .xlsx**, and **Import Excel…**: each worksheet of an existing file becomes a sheet, with column types guessed (dates, money, checkboxes, links). Formulas come in as their values.
- Who can see and edit it is set in Admin → one.solar → Roles & permissions (**See finances** / **Edit finances**). By default the Treasurer edits, Chief Engineers can look, and Members can't see it.

**Competitions (172):** **Finances → ⋯ → Competitions…** and **+ New competition** at the top right there, or **Open a competition** in the list beside **+ Add a purchase**, is for what people buy themselves on a trip.
- **Open a competition** before the team leaves: its name and days, the budget it counts toward (the last competition's to begin with, if it's still there; otherwise you pick one, and only budgets that have an amount are offered), up to what amount nobody has to approve (for the whole trip together, team card included), and the kinds people pick from, each with the category it counts toward. While it's open, Finances has a line to it above the tabs.
- Its page has what was spent of the category's budget, each purchase with who bought it, and **Owed to people**: one line per person. **Mark paid back** marks everything of theirs that has a receipt, with the day and an Undo, and they get one Inbox message. **Mark handed in** does the same for the receipts that went to the department. What has no receipt stays owed. A purchase with the team card counts and owes nobody.
- **All receipts** saves one PDF for the department: the list with the total, then every receipt on a page. A receipt that is a PDF itself is saved beside it.
- Each purchase is an order request that is already paid, so the budget, the cash flow, the Purchases tab and the season's download count it once, like any other.
- **Close it** (⋯) when everyone has added theirs. Nothing new can be added then; paying people back still works, and it can be opened again.

### Sponsors (Business Coordinator)
**Sponsors** (its own app, `/one.solar/sponsors/`) tracks sponsorships and donations on a board, and keeps every season for future teams. Above the board:
  - **Follow up now:** everyone whose follow-up date is today or past, the longest late first, with the stage, the amount, whose it is and **Log contact** (it opens the sponsor with the form ready). Five show, then **Show all**. **Mine** shows only yours. Sponsors who gave, were thanked or said no aren't in it, and with nobody to write to it isn't there.
  - **The season's money** as one bar: in, promised (Committed), in talks, and asked or to ask. Donated parts are said beside it, since they aren't money.
- **Board:** one column per stage: Prospect → Contacted → In talks → Committed → Received → Thanked, plus Not this year. Drag cards between columns (on a phone, use the small menu on each card). Each column shows its count; click its name for the list. **⋯ → Settings…** renames, adds or reorders stages and says what each means: asking, in talks, promised, money received, done or not happening. That decides what counts as promised or received, so a new name changes no total. It also has the list of types (Sponsorship, Donation, In-kind…), with a tick for the ones that are parts or a discount and not money.
- **Cards:** sponsor name, type, amount, season, lead, follow-up date, tags (e.g. aerospace, local, alumni), contact name / email / phone, website, plus two write-ups:
  - **About this sponsor:** who they are, what they gave, deadlines and paperwork.
  - **Tips for next time:** how we found them, who to ask, when to ask, what worked.
- **A sponsor's page:** the top says who they are: amount, type, season and lead (click one to change it), and the stages up to where they are. Press a stage to move them there, or use **⋯ → Change stage…**. Someone at **Not this year** has only that word. Under it the one thing to do: the promise that is longest late, with **Mark it done**; else thanking them, once something came in, with **Mark thanked**; else the follow-up, once it's due. The address to write to stands beside that button. Then **What we promised**, the write-ups, and **Notes and history** last. The details beside them are plain text: click one to change it. It saves by itself and offers **Undo**. **Show N empty fields** lists what isn't filled in yet. **Log contact** is there once: in the follow-up card when that is due, otherwise at the top. It also asks **Follow up again?** (in 1 week, 2 weeks, a month, a day you pick, or no) and shows the date that's there now; if you pick nothing, that date stays. Only people who can edit sponsors are asked. Beside it, **⋯** has Rename, Same sponsor as…, Stop reaching out and Delete. On a phone, Details opens with **Show**.
- **A lost connection never saves twice:** if no answer comes, the page says it can't tell, and trying again gives the first result back. This goes for new requests, purchases, refunds, comments, sponsor notes and logged contacts, also after a reload in the same tab (`orders/js/once.js`, migration 145). A request that was already submitted without your last changes says so and links to it.
- **Half-written text is safe:** you can type in the next box while the last one saves. If your sign-in expires, sign in again in the same tab and the note, write-up or promise you were writing is back. It's kept in that browser tab only, for 12 hours at most, and forgotten when you save it, choose to leave without saving, or sign out, or when someone else signs in.
- **What we promised:** a short list on a sponsor's page of what we owe them (logo on the car, two posts, a shop visit), one line each, with a date and a person if you like. Tick it when it's done; it keeps who and when. A ring says how many are kept, and one that's late moves to the top of the page. One that's late, or due within a week, is in the Inbox of the person named; if nobody is named, or they can't open Sponsors any more, it goes to the Business Coordinator. A card on the board says when one is late, and the **Promises** tab lists every open one from every season. **Renew** and **Ask again** move the unfinished ones to the new season's card; the finished ones stay with the old one. People with **Edit sponsors** add and tick them. People who can only see the board read them, and tick off the ones they're named on. (Needs `111_sponsor_promises.sql`.)
- **Say thank you:** when money or parts came in (a "money received" stage), the sponsor's page says to thank them, with their email beside it. The same line is in the Inbox of their lead; if nobody leads them, or the lead can't open Sponsors any more, of the Business Coordinator. **Mark thanked** moves the card to the first "done" stage and ends the line; **Undo** brings both back. one.solar never writes to the sponsor itself. Sponsors who were in Received before this update stay quiet, and so do imported cards. (Needs `198_thank_and_let_in.sql`.)
- **Watchers:** anyone who can see the board can watch a card; the coordinator can add others. Watchers get an email / Teams message when the card moves or someone adds a note (Admin → one.solar → Notifications → "Sponsor card updated"). Someone made the **lead** starts watching, and is told in Inbox → Updates (113).
- **Notes & history:** add notes after each call or email; moves, edits and money received are logged automatically, with who and when.
- **Money received:** moving a card to a "money received" stage asks how much came in, when, and (for people who see Finances) which Funding source it's part of, so it isn't counted twice. When a card reaches that stage, its amount is added once to the Finances sheet chosen in ⋯ → Settings… (e.g. **Income**), so the **Funds overview** updates on its own.
- **Follow-ups:** a card's follow-up date shows up on Home ("Follow up with…") for its lead and watchers.
- **Cars:** each card can say which car it was for (Sunrider, Flare, Blaze…). **All sponsors** has a car filter and names the car under the sponsor; new cards get the car of the season's other cards. (Needs `026_sponsor_history.sql`.)
- **Import from spreadsheet…:** brings in an old sponsor list or outreach tracker (.xlsx or .csv). Every sheet with a **Sponsor name** or **Company** column is read. Amount, level, what they gave, contacts, team member, system, category, outreach status, outcome and notes are recognised: level, system and category become tags; notes become **Tips for next time**; the rest (address, team member, why it matters…) goes in **About this sponsor**, and unknown columns are kept there too. Pick the car, the season (optional) and the stage (**Thanked** for a past car; a tracker's **Outreach status** / **Outcome** sets each row's stage: Email sent → Contacted, Declined → Not this year). The preview has a checkbox per row; totals, "Mitsuba?"-style questions and name-only rows start unticked. Imported cards have no watchers and never add money to Finances. Importing the same file again skips sponsors already there (same name, car and season). The spreadsheets themselves aren't stored. A team member's name becomes the card's lead only if exactly one person on the site has that name. **Renew** on an earlier car's card (no season) brings it to this season's board.
- **All sponsors:** one row each, closest to done first: how far they are (one step filled for each stage), the amount as a bar (green when it's in, striped when promised, gray when only asked), the lead's face and when to write next. Press a heading to sort by it. **Not this year** stays at the bottom, in gray. **Ask again** has the same rows, with how far they got last time and what they gave in all.
- **For future teams:** **All sponsors** lists every card from every season (pick **Every season**), searchable by name, contact, tag, notes and tips. Each card suggests **similar sponsors** (shared tags or type), and **Renew for next season** copies a card (contacts, notes, tips, watchers) onto next season's board.
- **Returning sponsors:** cards for the same sponsor on different cars or seasons are grouped (by name, ignoring "Inc.", plurals and punctuation) and marked **↺ Returning**. A card's **Over the years** lists the other cards, with what they gave and their tips. For the same sponsor under another name ("Digikey" / "Digikey Parts Distributor"), use **⋯ → Same sponsor as…**; **Not the same sponsor** splits a wrong match. **By sponsor** lists each sponsor once, with every car and season and what they gave in all, biggest givers first. (Needs `027_sponsor_outreach.sql`.)
- **Ask again:** past sponsors who aren't on this season's board yet, biggest givers first, with how it went last time. Tick the ones to ask, check the car, and **Add** them: each gets a card in the first stage with their latest contacts, notes, tips and files, no lead and no amount yet.
- **Outreach, like the tracker sheet:** cards have a **Priority** (1 = highest; P1 shows on the board, and **By priority** sorts the columns), a **Request category** (e.g. PCB sponsor, core material) and a **Date contacted**. Instead of "put your name in Assigned To before emailing", anyone who can see the board clicks **I'll reach out** on a card nobody has (they become its lead and watch it; **Nobody's on it yet** filters to the free ones). After emailing, the lead (or the coordinator) uses **✉ Log contact…**: it notes what happened, sets the date contacted, and moves a Prospect card to Contacted.
- **Tags:** the **Tags** button renames a tag on every card, merges two (rename one to the other) or removes one, and lists tags spelled differently that are probably the same ("aero-body" / "aerobody") with a one-click merge.
- Permissions: **See sponsors** / **Edit sponsors**. A **Business Coordinator** role has both (and can see Finances). Chief Engineers and the Treasurer can see the board and watch cards.

### Solar Evals (semester member reviews)
**[Solar Evals](https://one.ufsolargators.org/evals/)** (`evals/` in this repo) signs in with one.solar accounts and keeps its data in this database. (Needs `028_solar_evals.sql`.)
- **Rubrics:** the master template (from the master PDF) and a version per CE division. Saving always adds a new version; history, compare, and print the blank form.
- **Evaluations:** a CE fills out the form on the page: ratings, N/O, header blanks, feedback boxes. It saves as they go, and keeps its own copy of the rubric it was written on.
- **Who sees what** (enforced by the database): a **draft** only by its CE. **Finished**: also every CE, the **E-board**, and the subsystem lead picked on the eval. **Shared**: also the member, through the Order Form account that has the email the CE typed (sharing fails if no account has it yet), and the member can add comments. A shared eval is locked until the CE stops sharing it. Only drafts can be deleted.
- Permissions: **Edit eval rubrics**, **Fill out evals**, **See all evals**. Chief Engineers have all three; the new **E-board** role has rubrics and see-all. Admins have all three too, so Admins can read every finished eval. Leads and members need no role: what they see depends on the eval.
- Keep **Confirm email** on in Supabase (**Authentication → Sign In / Providers → Email**) once evals are in use. With it off, someone could sign up with a member's email before the member does and then read that member's shared evals.

### Finding things
- **Home:** click the logo (or "Orders") at the top left; it is the page the site opens on. On top is the one thing to start on: a request sent back to you, with what the reviewer wrote and **Fix and send again**, or the first one waiting for your approval, with what its budget would be after it. Then **Moving along**: your requests on their way, how far each is and who has it now (five at a time), with **Received** on the ones that are ordered. **Arrived lately** has **Again** to order the same once more. A first visit shows one drawing, how it goes and **New request**.
- **A request's page** starts with its way: Sent, Approved, Ordered, Arrived, with who did each and when, and one sentence that says what comes next and whose turn it is. If it was sent back, rejected or cancelled, the words of whoever did that are there. When only some items came it says how many; one you paid for yourself ends with **Paid back** instead of Arrived. When several people may approve it, the page says the role, not a name.
- **One orange button:** on a laptop the page's main action is at the top right (**+ New request**, **+ New sponsor**), with **▾** beside it for making anything else. An app with several things to make has one button for them, **+ New ▾**: Events lists an event, **Find a time** and a shift schedule; Inventory a part, a label to scan and a delivery; **Something in another app** has the rest. A page there with something only it does (**Start a count**) keeps that button. Where a page has nothing of its own to make, it says **+ Create**, in white. Each entry has an icon and a line saying what it's for, and **Report a problem** is always the last. On a phone the round **+** opens the same list.
- **Every page has the same top:** its name, its buttons, and **⋯** for everything else; tabs sit under the name.
- **Today → Your open requests** shows how far each of yours is and who has it now; **All** opens Requests with yours. For the Treasurer, the line for orders on the way says how many are from earlier seasons ("5 from earlier seasons").
- **Requests:** this season's requests, with **⋯ → Download Excel**, and a tab **Archive** once old spreadsheets were imported. **View → Season** has earlier seasons, and **Every season**. Each request is one line: a long name is cut with "…" (point at it, or open it, for all of it), the year shows only when it isn't this year, and a red date means it was sent and is late, with how many days. While the list is grouped by status, there is no Status column, only one for the **Received** button when something is on its way; the purchasing step stands beside the title, and each heading says whose turn it is ("Lee is approving these"). One of yours that was sent back is on top, with **Fix it**; your drafts are under it.
- **Your name (top right):** My account & notifications, Help (once your team writes it), and Sign out.
- **Links keep the filters:** the address of the Requests list holds its filters once you change them, so it can be bookmarked or sent. A plain link to Requests opens it with the filters you used last. A Space's money (Workbench → Summary) opens the requests it adds up.
- **Sorting:** click any column heading on Requests to sort by it, and click again to reverse. Filters, the season and **Group by** are under **View**, which names what is on. On a phone they are, with sorting, under **Filter**, next to the search box (the Queue's lists have a **Sort by** menu above them). Search by ID, title, requester, vendor, item name, part number or ticket number, and filter by status, subsystem, or "My requests".
- **Requests → Archive:** the old spreadsheets imported from Excel. Requests made on this site stay on Requests: View → Season. Type any words (item, vendor, part number, person, ticket) and filter by season, subteam, or status. Click a row to see every column exactly as it was in the original sheet.
- **Requests → ⋯ → Download Excel:** download a season (or all seasons) as an Excel file. Pick a **template**: the full export (every column, one row per item), or ones your leads made, e.g. the exact columns the department's purchasing form wants. There's one row per item, with request, approval, order, and delivery details on each row, ready to filter or pivot.

### Lists

For whoever changes the code. `orders/js/journey.js` works out where a request is, who has it and what comes next, once for every page; `orders/js/requestRows.js` draws the rows, the highlighted card and the List/Table switch; `orders/js/arriving.js` draws "Is it here?" and the item lines of an ordered or received request. The looks themselves are the shared ones in [look.md](look.md).
- Names of who approves or buys come from one read of the people, kept for five minutes (`team()`). A single person who can do it is named; with several it is the role.
- A page has one orange button: the card's. Rows have white ones.
- To approve and To order have no **Approve** or **Mark as Ordered** in the list: that is done with the items in view.
- The New request card works out the approval rule in the browser (`planFor()`), the same way as `compute_approval_plan` does when it is sent. It is only what the card says; the database decides.

### Admin

Admin opens on **All settings**: everything you may change, in every app, in seven plain groups (`orders/js/views/adminFront.js`; the list itself is `shared/settings-list.js`). On top are the settings you used lately on this device and anything that needs a look, like people waiting to join. A group with more than five settings shows five and **Show all**. Someone who may only change a few things sees just those.

**Find a setting** at the top of Admin, and **Ctrl + K** in every app, find a setting in your own words ("stop emails", "who approves"), also half typed or with a typing mistake. Your own settings come before the team's, and you only find what you may change. Opening one marks the exact spot on its page, and **← Back to results** takes you back to what you searched for.

**Admin** is its own app (`/one.solar/admin/`, the Admin card on the one.solar home screen). Its tabs are grouped by **where a setting applies**, and a line under the tabs says so:

- **one.solar**: applies to every app (accounts, positions, the season, the logo, the banner, notifications, the home screen).
- **Orders**: only the Orders app (the request form, approvals, how requests are shown).

What the other apps keep inside themselves is on Admin's front page, **All settings**, under the app's name.

On a phone, one menu lists every page, grouped the same way. Each page appears only for people whose roles allow it, and each has a **History** link (top right) listing earlier versions of its settings, with who changed what and when. What an earlier version didn't have yet (say, push notifications) stays as it is now, and for permissions the question says who gains and loses what. Approval rules come back without their budgets, which have a history of their own in Finances. AI access is never turned on or off by it. **Restore** puts back any earlier version, and a restore can itself be undone; if something looks wrong after a change, that's the first place to go.

**one.solar** (every app)
- **People** opens the one list of everyone (see [People, divisions and subsystems](#divisions--subsystems-for-people-056)): **Edit** on a line sets someone's roles and subsystems. One account works in every app. Only an Admin can give or take the Admin role or change an Admin's roles.
  - **Deactivate…** (in Edit; for Admins also under **⋯** on the person's page) is for someone who left the team. They become a **Former member**: they can't sign in or see anything of the team's, and their requests, approvals and evals keep their name. You can add why (e.g. "Graduated"). **Reactivate** brings them back; **Show → Former members** lists them, and their own page says **Former member** (or **Alum**) where the role was. Whether somebody graduated shows to people who manage people, and to the rest of the team for alums in the alumni directory. Only an Admin can delete an account for good, and only a former member's or a guest's; **⋯ → Removed people** keeps who was deleted, when and by whom.
  - If someone who was removed signs up again with the same email, their new account is flagged in People (and in a line under the top bar for everyone who manages people) with **Let them back in** or **Remove again**.
- **Who can do this?** (top of Roles & permissions): type what, in your own words ("approve", "who buys stuff", "edit budget"), or a person's or role's name. It lists who may do it and the role or approval rule that lets them; a name shows what that person may do. Where the answer depends on one eval, event or private Space, it says so.
- **Roles & permissions:** add your own roles, rename any role, or delete custom ones, and a checkbox grid of what each role can do in every app (Orders, Finances, Sponsors, Solar Evals, Admin). Only Admins change these ("Edit roles & permissions"); others who manage people see them read-only. The tick **Part of the E-board** gives everyone in a position what the E-board can do; who joins or leaves is said before it's saved. **⋯ → First week…** changes what Help shows that role as "Your first week"; "Use the standard one" goes back. Safety rules: at least one person must always keep **Manage people**, the Admin role always keeps **Edit roles & permissions**, and the last Admin can't stop being one, so the team can't lock itself out.
- **Team & season:** the team name, who can make a one.solar account (allowed email domains), the request ID prefix (Orders' request numbers), and **Open New season** (see *Starting a new season*). The season is shared: Orders numbers and archives by it, and Finances and the Sponsors board open on it. Solar Evals goes by semester instead.
- **Logo & accent:** upload the logo and pick the accent color. Every app shows them (the top bar, buttons, the line under the top bar) and so does the sign-in page, where a light logo with a see-through background stands on the navy instead of a white tile. A logo that doesn't load there is replaced by the standard one. Emails and Teams messages have it too: saving keeps a copy of it as a picture with an address of its own, which anybody can open.
- **Banner & messages:** an announcement banner at the top of every app for everyone signed in (with an optional end date), the sign-in page, and the team's own text at the bottom of **Help**, and a line of your own under the title of a page in Orders, Finances or Sponsors (empty: no line).
  - **Sign-in page:** the picture (choose, drop or paste one; click the part that must stay in view), a description of it for people who can't see it, the title, the text, up to six links, and a message under the box. The preview shows the page on a laptop or a phone, light or dark. **Use the standard one** takes any of them back. The Alumni page has the same picture. Who may change the logo may change this.
  - Anybody can read this page without signing in, and a picture stays on the site's public storage after it is replaced, so an earlier version can be restored. Links can go to a web address or a page here (`sgaa/`). If a picture doesn't load, the standard one shows. In the code: `shared/sign-in-page.js`.
- **Notifications:** email and Microsoft Teams messages from every app, grouped by app: Orders' request updates, Sponsors' watched cards, and Solar Evals (see below).
- **Home screen:** opens the one.solar home screen ready to change: sections, added links, and who sees which card.

**Orders** (only the Orders app)
- **Request form:** change the request form without touching code. Each question is one line; open one to change it. Move it by dragging its handle, or with **Move up** and **Move down**.
  - Rename, reorder, hide, or require/unrequire fields.
  - Add your own fields: text, number, date, dropdown, yes/no, link, or a **section heading** to group fields.
  - **Rules** (per field):
    - **Show only when…** another answer matches, e.g. "Scholarship form sent?" only when "Scholarship funding?" is Yes. A hidden field is never required, which also gives you "required only when…".
    - **Allowed range** for numbers and **maximum length** for text.
    - A **default value** for new requests.
    - The database enforces all of these too.
  - The Excel export follows the form automatically.
  - Request title, item name, quantity, and unit price are locked because totals and approvals depend on them.
- **Dropdowns & rules:** the options of every dropdown on the form (built-in ones like Subsystem and Priority, plus any you add, e.g. "Cost center"), and the request rules: one vendor per request, shipping as one total, ticket number required.
- **Approval rules:**
  - Rules are checked from the top when a request is submitted; the first that matches decides who approves. A rule can look at any answer on the form (e.g. Cost center is Battery) and/or the total (e.g. $1,000 or more).
  - Each rule lets **any Chief Engineer** approve, sends it to **specific people** (any one of them, or **all** of them, e.g. two CEs for big orders), or **approves automatically** (e.g. under $25).
  - No matching rule → any Chief Engineer, as before. Admins can step in. When a rule needs **all** of several people, an Admin can request changes or reject, but an Admin's approval doesn't replace theirs.
  - Someone who left the team never holds a request up, also one that was already waiting (117): the rule goes on without them, and if nobody it names is left, any Chief Engineer or Admin can approve (the request says who). The rule shows a warning. A person still has to approve: if everyone else already had, one of them approves again to finish it.
  - Only an Admin can take someone off the team (Deactivate, Graduated, a new season) while an approval rule names them or a waiting request needs them (117). Anyone else sees why the button is off. In New season, "graduating" or "leaving" for them counts only from themselves or an Admin. Step 5 names who won't leave yet and which rule it is; on step 1 an Admin can press **Confirm**. If a Chief Engineer starts the season, those people wait for an Admin.
  - **Budgets** are set by the Treasurer in the Budgets card on **Finances**.
- **Lists, layout & Excel** (three sections):
  - **Request lists:** choose the columns of the Requests list. Any request field works, including custom ones like Cost center, plus values like Total, Vendor, and Approved date. Also set its default sort, and which filters appear above it.
  - **Request page:** which fields show in a request's Details box and Items table, and in what order. Also: fields only leads see, who gets copy buttons, and whether Items comes first.
  - **Excel templates:** your own columns and headings, one row per item or per request, an optional status filter, and a file name.
- **Statuses & colors:** rename how statuses are shown (e.g. "Ordered" → "Purchased") and pick their colors, plus priority colors and colors for dropdown answers (e.g. one per Cost center). Only the display changes; the workflow stays the same. Finances shows the same statuses.
- **Logos and icons** (one.solar section, Admins): one picture for each company, wherever its name stands: on orders, purchases, the Sponsors board and in Funding. It can be a picture (PNG, JPG or
  WebP), one of our icons, or up to four letters on a color. **Also written as** joins other spellings ("Volt Hut", "volthut.com"); no order or sponsor is changed by it. Without a picture a company keeps its two letters.
  - **On the pages themselves:** press the picture on a request (whoever may order parts), on a sponsor's page (whoever may edit sponsors), or beside a source in **Edit funding** (whoever may edit Finances).
    A company that is both a vendor and a sponsor can be changed by either. The window says who changed it last, and the notice after saving has **Undo**.
  - **Add many at once:** choose the pictures and a `list.csv` together. It shows what it will do with each line, and changes nothing until you confirm.
  - **Who sees them:** everyone on the team sees vendors' pictures. A company that is only a sponsor or a funding source shows its picture only to people who can open that page.
- **Import old orders:**
  - A **past season** goes into the Archive with every column kept.
  - **This season's** sheet becomes real requests. When an **Admin** imports it, they keep their approvals, order status, ticket numbers and shipping. When anyone else does, orders marked Approved, Ordered or Received come in as **Submitted** and wait for a Chief Engineer; what the sheet said (status, approver, ticket, where it is) stays on the request, under Details and in its History. If the orders were really placed already, ask an Admin to import the sheet.
  - Every imported request says who imported it, and from which file.
  - Columns are recognized by name: the team's own sheets, and common names like Qty, Unit price, Requested by, Status and Link (`NAMES` in `orders/js/sheetImport.js`). The preview says when there is no price, quantity or requester column, and which rows have no date it can read; those get today's date.
  - **Prices:** when a sheet has both a price and a total, the numbers show whether “Price” is for one or for the whole row, and whether the total has shipping in it. When they can't show it (only a “Price” or “Cost”, or numbers that don't fit), the preview asks, and nothing can be imported until it's answered.
  - **Statuses:** “To order” or “Haven't ordered” isn't ordered, and “Denied” under approval is a rejection. A status it doesn't know shows as **Unknown**: that order waits for approval, with the sheet's words in its notes. Subtotal and total rows are left out.
  - Columns with no place on the form become new item fields. They're added after the orders are in, so an import that fails changes nothing.
  - Imported requests are linked to people's accounts by the Requester name ("Bella N" → Bella Nguyen, or "Josh" when there's only one Josh), so they show under **My requests** and their requester gets notifications. This also happens when someone signs up later or fixes their name on My account. If a match is wrong or missing, a lead can pick the right person under **Account → Change** on the request's page.
  - You see a preview before anything is saved, with a checkbox per request. Orders already on the site (same person, day and total) start unticked, so you can re-import an updated copy of the sheet to add just the new rows. The same person, items and prices under another day (a date added since) is marked “Maybe the same as” and starts unticked too.

**Settings kept in each app**
- **Sponsors:** **⋯ → Settings…** (the board's stages, sponsor types, and which Finances funding line received money goes to) and **⋯ → Tags** (rename or merge tags), both on the Sponsors board.
- **Finances:** **⋯ → Edit purchase steps…** (the department's purchasing steps) and the **Budget** tab.
- **Solar Evals:** the **Forms**, **Questionnaires** and **Settings** tabs.
- **CE Scope Map** (open a topic, then **Edit**; [scope-map.md](scope-map.md)) and **GatorWire** (**Who can edit**, under the Saved button).

---

## Dark mode

Account menu (your name, top right) → **Appearance**: **Auto** follows your phone or computer's light / dark setting, or pick **Light** or **Dark**. It's remembered on each device. Dark mode uses GatorWire's navy and UF orange. The default logo has a dark-mode version (`shared/assets/solar-gators-logo-dark.png`); a custom logo from Admin → one.solar → Logo & accent is used as is in both. (Colors: the tokens at the top of `shared/onesolar.css`, which every one.solar app shares, and the `[data-theme="dark"]` section of `orders/css/styles.css` for Orders' own parts.)

## Installing it as an app

one.solar can be installed like an app, with its own icon, opening the home screen in its own window without the browser bar. One install covers every app. It's the same site, so it updates by itself. (Until December 2026 only Orders could be installed; an Orders app installed before then still works, and reinstalling it gets the one that opens the home screen.)
- **Android, or Chrome / Edge on a computer:** account menu (your name, at the bottom of the sidebar) → **Get the app**. It installs it, or shows the steps for that browser.
- **iPhone / iPad:** the same **Get the app** shows the steps, with pictures: in Safari, Share (the square with the arrow) → **Add to Home Screen** → **Add**. In another browser or inside another app it says to open Safari first.

The steps for every phone and browser are in one place, `shared/install.js`.

It needs a connection to load requests; offline it opens the last copy of the pages. (Files: `manifest.webmanifest` and `sw.js` at the site root, icons in `shared/assets/` from `python tools/make-icons.py`. `orders/sw.js` only removes the old Orders-only worker from devices that had it.)

## Email, Teams and push notifications

Once your leads turn them on (**Admin → one.solar → Notifications**), the site messages people when something needs them:

| When a request is… | Who hears about it |
| --- | --- |
| Submitted | Whoever has to approve it (any CE, or the people its rule names) |
| Approved | The requester, and the Treasurer ("ready to order") |
| Changes requested / Rejected | The requester, with the comment |
| Ordered / Received | The requester |
| Cancelled by the person who asked for it (179) | Whoever approved it, and the Treasurer |
| Any status change | Everyone watching the request |

**In the Inbox (113, 152):** approved and ordered are also in **Inbox → Updates**, for the requester. So are rejected, cancelled and arrived, with who, why or where it is, for the requester and everyone watching. If the order is put back, the line goes away, or says so if you had read it. Several orders changed in one go are one line. Whoever owns unfinished Workbench items waiting on a rejected or cancelled order (the Space's lead when nobody owns them) reads "This part isn't coming", and so does the item's page. When it arrives, the owner of the work reads that it's here (195), unless they asked for it or watch the order and were told already. Each kind has a tick box under **Inbox** on My account; turning email off doesn't turn it off there.

Messages go to your UF email and/or a Teams chat from the Power Automate bot, with a button that opens the request. A message about a request starts with what happened and its name ("Ordered: M5 socket head screws"), then shows its amount, vendor and number and how far it is (Sent, Approved, Ordered, Here; or Sent, Approved, Paid back when somebody paid for it). Leads choose which events use email, Teams, or both, and can reword every message (the steps stay above their words). On **My account** you choose for yourself: turn email or Teams off completely, or mute single messages (e.g. keep "needs your approval" but skip "your order arrived"). "Needs your approval" messages wait a little (30 minutes by default) and are skipped if the request was already decided, so a CE approving their own order doesn't ping the other CEs. You never get messages about things you did yourself.

**Push notifications (189)** show up on a phone or computer even when one.solar isn't open. They're on for the team unless an Admin turns them off in Admin → Notifications, and you get none until you press **Turn on** under My account → Notifications, on each device you want them on (an iPhone needs one.solar on its Home Screen first; the page shows how). They are short: what happened and a name, never an amount, a reason or a comment. Several requests to approve come as one. Tap one to open the page. **Turn off** or **Remove** there ends it for a device, and signing out does too. Every app has **Get the app** in the menu under your name.

## Starting a new season

Once a year, a Chief Engineer, the Treasurer or an Admin opens **Admin → one.solar → Team & season → Open New season**. Seven steps on one page take the team over; everyone who may start a season sees the same page and what's done. Steps 1 to 4 are plans: nothing changes until step 5.

1. **Who is coming back?** From May to August everyone has one question in their Inbox: coming back, graduating or leaving. The page counts the answers and asks who takes each leaver's open work. You can fill in an answer for someone who told you.
2. **Last season's orders and money:** once for each group, or one by one. Approved: keep in last season's budget, move to the new one, or cancel (the Treasurer). Ordered: ask each requester whether it arrived. Drafts and sent back: move, delete (kept 90 days in Recently deleted) or leave. Waiting: leave for the Chief Engineers, or move. People who see Finances also see the purchases added there that were never ordered (we're not buying it, move it, or leave it) and money that hasn't come in (still waiting, or it isn't coming); the Treasurer picks these.
3. **This year's leads:** last year's person and who takes over. Roles change the day the season starts. Whoever has a role now can also pick their own successor, here or under **Who takes over from you?** on the Inbox's season page. It warns when nobody would be Treasurer. You can only pick for roles you could give on People; the others say **An Admin picks this**. Every saved pick is on this page and on step 5, with who made it (115).
4. **Work not finished:** each Space's lead decides, here or from their Inbox: carry on without the old dates, archive (can be restored), or leave as it is.
5. **Start the season:** what will happen, what isn't finished, and one button. It always offers the season right after this one, so a year can't be skipped, and a second person pressing it is told who already did.
6. **Money** (the Treasurer; also in their Inbox until it's done): copy last season's budgets, bring in what was left over (or the shortfall), and put past sponsors back on the board.
7. **Outside one.solar:** the accounts to hand over (Supabase, GitHub, the email flow and the team Gmail), each ticked by someone. **Edit the list** adds, renames, moves and removes them.

Starting a season also:
- **Numbering:** restarts request numbers with the new year (**SG27-001**, **SG27-002**, …). A moved request gets a new number; links with the old one still open it.
- **Budgets:** files last season's away; the new one starts with the same categories and no amounts.
- **Keeps the season that ended (138):** its budgets with their names, order and amounts, its purchases and who they were for, the money that came in, what sponsors gave, the notes, and who was in which subsystem and who led it, as they were that day. Renaming or deleting a category or a subsystem later doesn't change it, and nothing in a finished season can be edited by accident. Seasons that ended before this have no such copy.
- **Requests, Export & Archive:** the new season shows by default, and last season's requests are under View → Season with their full history.
- **Welcome:** everyone sees their subsystem, who leads it, and their open work once on Today.

**In the middle of the year:** My account → **Your roles** → **Hand over…** gives a role you have to someone else right away (109). You don't keep it, and People → ⋯ → Role changes shows it. You can only hand over a subsystem you lead, and you stop leading it; someone who leads two keeps the other one. The successor is told in Inbox → Updates, here and when the season starts (110). This moves the role, not the work: **What you still hold → Hand over…** in the same place moves your open work, and leaves your account and roles as they are (150).

**Notes for a role (116):** My account → **Your roles** → **Notes** has four optional boxes for whoever comes next: what's half finished, what comes up every year, who to talk to outside the team, and what you'd do differently. They belong to the role (for a lead: the subsystem), so each season adds one and the older ones stay below. You can write any time you have the role; they're offered when you pick a successor, and you can finish yours for 30 days after handing over, also as an alum. The successor's Inbox message links to them, also when an Admin gives them the role.
- **Who reads them:** whoever has the role now, whoever wrote them (their own), and Admins. Chief Engineers and the Treasurer read only those of the roles they have or had themselves. If two people have a role, each writes their own and reads both.
- **A role nobody has:** the notes wait. An Admin opens them from **New season → This year's leads**.
- **Undo** of a season change, deleting an account or deleting a role never deletes a note. No passwords belong in them.

**Who may change people** is the same as on People. Changes the person starting may not make (Treasurer and Chief Engineer are handed over by an Admin, or by whoever has them now) are listed on step 5 for someone who may, with **Finish these now**. A pick also waits when whoever made it couldn't give that role, or when it was saved before 115 and nobody knows who made it: an Admin checks step 3 and saves it again. **Undo** is refused when it would change roles you couldn't change yourself (an Admin can undo it), or when it would leave the team with no Admin (make one more person an Admin first).

**Two people on the same step (128):** saving keeps what someone else saved meanwhile. Only when both changed the same line is the second one refused, with a message saying who it is now. If someone handed over their own role, an Admin can put it back on step 3 by picking them again; the holder can still choose once more from their Inbox.

**Someone who is leaving too:** steps 1, 3 and 5 say when the person picked for someone's work or role is leaving as well. Work picked for them is left without an owner when the season starts, and step 5 lists it.

**An Admin who hands over Admin in the same start:** everything else is done first, so it all happens in one go. Nobody can take themselves off the team: an Admin who is leaving too is finished by the new one.

**Who may answer for someone (115):** people who start seasons can fill in an answer for someone who hasn't answered. What a person answered themselves, only they or an Admin can change, and only an Admin can answer for an Admin. Step 5 names everyone who leaves, and who filled it in.

**Undo:** step 5 has **Undo** (it also takes the kept copy away; starting again makes a fresh one) until the first new request is submitted, or a purchase or funding source is added to the new season. It puts back numbers, budgets, moved, cancelled and deleted requests, dates, archived items, owners and roles. Anything someone changed since stays as they left it: a subsystem that somebody else leads by now stays theirs, if they're still a lead after the Undo. If the Undo takes the lead role from them, whoever led it when the season started gets it back (if they're still on the team, and you may give that role). Step 5 says all of this before you press Undo, also which subsystems nobody will lead, and keeps naming those afterwards until somebody leads them. Drafts begun since get an old-season number.

**Drafts from last season:** a draft, or a request sent back for changes, joins the new season when it's submitted: it gets a new number, counts against the new budget, and its History says what it was. Links with the old number still open it.

Also hand over the roles: give the new Chief Engineer and Treasurer their roles in **People**, and set graduating leads back to Member (or deactivate those who left). Taking a role from the only person who has it gives a warning first.

---

## Questions

**How do I get an account?**
Go to the site, click **Create an account**, and use your @ufl.edu email. Click the link in the email you get. You start as a Guest and see almost nothing until a Chief Engineer, an E-board member or an Admin accepts you.

**I submitted something with a mistake.**
Ask a Chief Engineer to **Request Changes**. The request comes back to you to edit. Submitted requests can't be edited directly, so what gets approved is what was reviewed.

**The price changed after approval. Does it need re-approval?**
No. The Treasurer can **Edit costs** at any point after approval, and the change and reason are recorded in the request's History for everyone to see.

**Where are the old order sheets?**
In **Requests → Archive**, once a lead has imported them (Orders → Settings → Import old orders). Each season is searchable, with every original column. This season's sheet is imported as regular requests instead, so it can keep moving through ordering and delivery.

**Is our order data public?**
No. The website's code is public on GitHub, but the order data lives in a private database. Only signed-in team members can see it, and the database itself enforces who can approve, order, or change anything.

**Something's broken or I have an idea.**
Tell the Chief Engineer or Treasurer, or open an issue on this GitHub repository.

---

*Maintaining the site (setup, database updates, running it locally, how the code works): see [MAINTAINING.md](MAINTAINING.md).*

## Pictures in texts

(164; Workbench has had them since 161.) A formatted box takes pictures: paste one, drop it, or press the picture button over the box. It lands where the cursor was. Click it to size it by its corner, describe it or take it out. It uploads behind the text: saving waits for it, and one that didn't make it says so, with **Try again**.

**Who can open a picture:** exactly the people who can read the text it's in, asked again every time.

| Where | Who can open it |
| --- | --- |
| An order's text questions | whoever can open the order; in a **Leads only** question, leads and the requester |
| Comments on an order, a part or an event | whoever can read that comment |
| A sponsor's write-ups and notes | whoever can see Sponsors |
| Season notes in Finances | whoever can see Finances |
| Notes of an event, a poll or a shift schedule; "do differently next time" | whoever can see it, also people who joined with its link |
| Notes for the next person in a role | whoever has the role, now or later, and Admins |
| The team's Help page | everyone signed in |

- **Not saved yet:** a picture in a new order or event is only its author's until the text is saved. If it's never saved, or the picture is taken out and nothing uses it, its file goes after 30 days, the next time its author adds a picture.
- **Outside the full text** (lists, Excel, emails, Inbox, Teams, search, a person's AI) it reads *[picture: what it shows]*. An AI can't open the files.
- It's never a receipt (a refund still asks for one) and isn't listed under an order's files.
- **No pictures in** the banner, the sign-in message, the Alumni page and Solar Evals. A question about each *item* of an order takes none either: it shows in a table.

How it works: the text holds only a mark with the picture's id, `![what it shows](picture:<id> 320x213)`. `os_text_pictures` says which record a picture belongs to and is filled in when the text is saved; `os_picture_open` decides who may open it. In the page: `orders/js/textPictures.js` and `pictureStore.js`. A new formatted box takes them with `data-pictures="text"`, and its table needs the trigger and a rule in those two functions.

## Orders' subsystems are the team's subsystems (146)

The Subsystem choices on a request and **Admin → Divisions & subsystems** are one list. A choice is linked when its name is a subsystem's, ignoring case and spaces.

- **A rename** there shows in Orders at once: the choice, requests of every season, "show if" conditions, approval rules, the choice's color, and the budget line with that name when requests start from the subsystem (this season's only: a finished season's money keeps the name it had). If a division or another subsystem has the same name, the budget line stays and the new name goes under it. Saved filters, old links, drafts and an earlier version put back from History use the new name.
- **Its Workbench Space is renamed too** (154), unless someone gave the Space a name of its own in its Settings: a Space follows while it's called what its subsystem is called. Its key and item numbers stay, and the Space's history says it. Spaces left behind by an earlier rename aren't touched; rename those once by hand.
- **Renamed back** (or **Undo**): only what is the subsystem's goes back: its requests and purchases, also the ones made in between. An old request or purchase that had the new name already stays as it was. If nobody changed the settings in between, they are put back exactly.
- **Who may:** the list itself needs *Manage inventory* or *Edit settings*, as before. Orders follows a **Chief Engineer's** rename everywhere (154: naming subsystems is their job), and nothing else of theirs: approval rules, budgets, linking, adding and archiving need the rights below. For anyone else Orders only follows when the person could make the same change there: *Edit settings* for the form; *Workflow* too when an approval rule names the subsystem; *Workflow* or *order requests* when a budget line does. Otherwise (an Inventory manager) only the team's list changes, as before: Orders keeps its name and choices, also when the new name is one of Orders' own choices, and **Not linked yet** shows the difference until an Admin or the Treasurer links the old choice.
- **Added, restored, moved:** the choice appears, in the team's order. **Archived:** it's no longer offered; requests that have it keep it, and the Requests list can still filter by it.
- **Orders → Settings → Dropdowns & rules** has a tick per subsystem (offer it or not) and a box for Orders' own extra choices ("Other").
- **Not linked yet** lists choices that match nothing. Nothing is guessed: someone who may edit settings picks the subsystem, or keeps it as Orders' own. **Undo** puts the requests, rules and budget line back, until the settings are changed again.
- **Refused:** a rename to a name that is one of Orders' own choices ("Other", or one nobody linked): the two would mix and couldn't be told apart again. Pick another name, or link the choice first. And a rename or link to a name Orders already has, when an approval rule treats the two differently. It would change who approves; make the rules the same first.

What each rename or link replaced is kept in `org_name_changes`, which no page reads or deletes.

## Divisions & subsystems for people (056)

**New people, one at a time:** press **Accept** beside a name. The message then asks once which subsystem they're in, with the list (only the subsystems you may already change); close it and they have none yet.

**New people, several at once (156):** on **Today → Waiting to join the team**, or **People → Waiting to join**, tick the ones you know, choose a subsystem under **Put them in** if you like (only the ones you may already change), and press **Accept 4**. Nobody starts ticked. Someone who hasn't confirmed their email, or was removed before, can't be ticked: look at them on their own. If one doesn't work the others still go on, and the page says who and why.

People are in the CE divisions and subsystems listed in **Admin → Divisions & subsystems**. Someone can be in several subsystems, in any divisions, or in a whole division without a subsystem (e.g. a Chief Engineer). ★ marks their main one.

- **My account → Division & subsystems:** everyone sets their own, except that Subsystem Leads and Chief Engineers can leave a place but not add themselves to a new one, because they manage its Workbench Spaces (098). An Admin, someone else who can Manage people & roles, or a Chief Engineer in that division adds them.
- **Who leads what (115):** being in a subsystem doesn't make a Subsystem Lead its lead. The box **Leads …** in People → **Edit** does (or the lead in Admin → Divisions & subsystems), and only someone who may place people there can tick it, never the person themselves (an Admin can). A lead manages that subsystem's Workbench Space and reads its self-evals. Giving someone the role makes them lead the one subsystem they're in; if they're in several or none, People lists them under **Leads to check** until someone chooses. Whoever was a lead before 115 kept every subsystem they were in; the same place asks once whether that's right.
- **People** is the one list of everyone (146; it was three: People, and two pages in Admin, Users and Divisions & people, whose addresses open it). By subsystem: a block for each division in its color with its Chief Engineer, and in it a band for each subsystem, the lead first and larger, everyone else as a face and a name with their roles under it. People who may edit someone get a pencil beside the name. Or A to Z, a plain list with Joined and **Edit**, 50 at a time. Under **View**: division, subsystem, role, when they joined, former members and the order. Quick buttons above the list show who waits to join, signed up again after being removed, has had no subsystem for two weeks (⋯ changes how long), or leads nothing yet.
- **Edit** on a person opens one panel: subsystems, which they lead, roles, and leaving (hand over their work, Graduated, Deactivate). Roles and subsystems are saved together or not at all (`person_save`, which calls the same two functions as before, so every rule still applies). **⋯** has the role changes and the removed people.
- **Who may:** people who can **Manage people & roles** change anyone. People who can **Change people's subsystems (own divisions)** (`people.subsystems`, Chief Engineers by default) change only the divisions they're in themselves, so an Admin puts a new CE in their division first. (CEs can also "Manage people & roles" by default, which already lets them change anyone; untick that for CEs if you want them limited to their division.)
- **New people (118):** the "You're in" card on Today asks which subsystem they're in (or "Not sure yet"), then shows its lead, its Workbench Space and their next event. The subsystem's leads get one line in Inbox → Updates ("Pedro joined Battery"), also when someone joins later in the year. Whoever can change people's subsystems has a **No subsystem yet** filter in People: people on the team for two weeks or more (⋯ changes how long) who are in none.
- **Solar Evals** fills in a self-eval's subsystem (when it's on the evals' Subsystem list) and picks the form variant named after their division; a new eval about someone does the same. When picking who gives input, people in the same subsystem come first, and with the evaluation chart's "Input picked from" (e.g. Subsystem Leads) only the lead of their own subsystem is offered when there is one.

**Filled in from Solar Evals (057):** anyone with no division or subsystem yet gets the one their latest eval names (its Division and Subsystem, matched by name, ignoring case and a trailing " CE"; a subsystem, else the whole division). It ran once for everyone who did an eval before 056, and runs again whenever an eval is saved. It never changes anyone who already has one, and it leaves out Subsystem Leads and Chief Engineers, who are added by hand (098). Names that match nothing in Admin → Divisions & subsystems are skipped.

The database (`set_person_org`, `person_org`) enforces who may change what.
