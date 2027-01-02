# How one.solar looks and works

Dates, statuses, faces, kinds of things, rings, the one highlighted card, empty pages and division colors: [look.md](../look.md).

The parts every page is built from. Use them instead of making another, so a change in one place changes every app.

**A visual change needs a yes first.** Show the person what it looks like now, what it would look like, and how a tool
people know (Linear, Attio, Vercel, Railway, Raycast, Jira) handles the same thing. Then wait. Approving one page doesn't
approve the others.

## Colours, sizes, dark mode
[`shared/onesolar.css`](../../shared/onesolar.css) starts with every variable. Never write a hex colour in a page or an
app's stylesheet: dark mode only follows the variables. `tests/tokens.test.mjs` counts them, and fails when there are more.
- **A state** (`.is-bad`, `.is-open`) always names its part: `.fin-row.is-bad`. Alone it also colours other apps (`tests/structure.test.mjs`).
- **Surfaces and text:** `--bg`, `--surface`, `--surface-2`, `--border`, `--border-soft`, `--text`, `--muted`.
  `--well` is a board's column, `--raised` the chosen side of a switch. The greys have no blue in them, in light and in dark.
- **Boxes:** what belongs together shares one box, with a line between the parts (`.pm-item-main`, `.sp-main`, `.os-record`).
  No box in a box: a table or list inside a card gets a line above and below. A single sentence has no box.
- **A switch** (two or more ways to look at the same thing): `.segmented`, in every app.
- **Meaning:** `--st-info-…`, `--st-success-…`, `--st-warning-…`, `--st-danger-…` (`-bg`, `-fg`, `-bd`). Orange is the
  brand: the main button and the active tab, not a warning.
- **A colour people pick** (statuses, kinds of work) is one of the named tones, `tone-blue` and so on (`COLOR_TONES` in
  [`ui.js`](../../orders/js/ui.js)).
- **Sizes:** text `--fs-xs` to `--fs-xl`, corners `--r-sm` / `--r` / `--r-lg`, controls `--h-control`.

## A page
- **Width:** a page is as wide as the window beside the side bar, open or closed, up to 2000 px (`--page-max` in `shared/onesolar.css`). A page to fill in,
  set up or read stays at 1280: add its address to `FORM_PAGE` in `orders/js/router.js`. Running text and comment boxes stay readable by themselves.
- **Header:** `.page-header`: the name on the left; on the right **one** main button, then `moreMenu([...])` ("⋯") with
  the rest.
- **One orange button on the screen.** Mark the page's main button `data-main="New request"` and leave it a plain `.btn`: the
  top bar shows it ([`main-action.js`](../../shared/main-action.js)), and on a phone it stays on the page in white. Draw it only
  for people who may use it; everyone else gets "+ Create", which is always white. A form's Save or Submit is `.btn-primary`, and then the top bar's
  button turns white by itself. Buttons in rows and cards are plain.
- **Explanations** go behind one "How this works" line: `howItWorks()` in [`shared/help.js`](../../shared/help.js).
- **Tabs:** `.page-tabs`. Keep the ones people use in view; a page's settings are a gear at the end, as in a Workbench Space. Only a
  long row puts the rest in a "More ▾" tab.
- **Nothing here yet:** `.empty`, saying what to do next.
- **The top bar, side menu, + Create and breadcrumbs** come from [`shared/frame.js`](../../shared/frame.js). The app's name at the top
  left is a link to that app's first page, in every app (`linkAppName()` in [`account-menu.js`](../../shared/account-menu.js)); the
  parts of the breadcrumb before the last are links one level up. In the side menu one row is lit: the page you are on.
- **One orange button on a page, in the top bar.** It is what this page makes most
  (`setMainAction({ label: 'New item', act })`, as in Workbench), with an arrow beside it for everything else. Where there is nothing like that, "+ Create" is there in white. An app with two
  or more entries in `CREATE` (Events, Inventory) says "+ New ▾" there, and lists them. Buttons that
  add something inside the page are plain. A form's Save stays orange.

## A record's page
- **One order everywhere**, on the page and in the side panel: title, the next step, the content, the facts (Properties, Watching,
  Related, Files), and the activity last. Wide, the facts stand beside the rest. In one column
  [`recordPage.js`](../../orders/js/recordPage.js) really moves the parts, so Tab goes the way the page is read: never use CSS `order`.
- **The action stands with what it's about.** What somebody needs to decide (the reason, the items, the host's note, the address)
  is in the same box, just above the buttons. The full list stays in its own place below.

## Lists and tables
- `.table` inside `.table-wrap`; numbers get `.num`. Same columns in the same order when two lists show the same thing.
- One row above it: on the left the quick buttons or views and the count, on the right search and one **View** button with every filter, the grouping and the rest. It names what is on
  ("View: only mine, 2 filters"), so nothing changes the page unseen. `listBar()` in [`listBar.js`](../../orders/js/listBar.js), or
  `workBar()` in Workbench; both draw it with [`viewBar.js`](../../orders/js/viewBar.js).
  A button that filters in one press is `quickButton()` from there, in every app: framed, with a dark frame when it is on.
- A click on a request or a part in any list opens it in the side panel, without a line of code (`bindPeekLists`); other rows: `bindPeek`, both in [`peek.js`](../../orders/js/peek.js); Ctrl+click opens the page. Back closes the panel (or only the pop-up on it), Forward opens it again. Opened with Enter, the panel takes the
  keyboard; closing it goes back to the row.
- **The main lists on a phone** (Workbench List and All work, Requests, Evaluations): two lines a row, name first, then the few
  things people scan for; the rest is on the item itself. Their toolbar opens from one Filter button: `filterSheet()` in
  [`filter-sheet.js`](../../shared/filter-sheet.js), which uses the page's own toolbar, so there's nothing to keep in step.
- Other tables become one card per row on a phone: `.stack-mobile`, with `data-label` on each cell.

## Numbers
- **Say it once.** A number stands in one place on a page; a heading above a list has its count, not its total again.
- **Details where you point.** Pointing opens the small card at the thing itself, only with what isn't beside it: `pointAt()`.
- **Figures, not sentences.** Two or more numbers each get their label, side by side: `figures()`. No codes like "0 / 0 / 0".
- **The answer is the biggest.** What people came to find out (what's left, what's still to come) comes first and largest.

## Picking and typing
- **People: always a box you can type into.** Never a list of tick boxes, and never a plain `<select>` of the whole team.
  `openPicker` in [`pick.js`](../../orders/js/views/projects/pick.js); in a form `peoplePicker` (several) or `personSelect`
  (one) in [`events/people.js`](../../orders/js/views/events/people.js).
- **One line of text:** `askText()` in [`shared/ask.js`](../../shared/ask.js). `check` says what's wrong right under the box.
- **Long text** (descriptions, comments, notes, anything over a line): add `data-rich` to the `<textarea>`. It gets the
  small toolbar, keeps plain text with marks (`**bold**`), and everything that reads the textarea still works. Show it with
  `renderRichText()` in a box with class `rt-text`; in table cells, exports and notices use `plainText()`. Never show the
  saved text as it is ([`shared/rich-text.js`](../../shared/rich-text.js)).
- **"@" in a text box** picks a person: `bindMentions` in [`mentions.js`](../../orders/js/mentions.js).
- **A long pop-up** scrolls between its title and its buttons, which stay in view: by itself (`shared/onesolar.css`, "A pop-up that is longer") for
  `dialog > form > h2 … .form-actions`. Save comes last, at the right.
- **A pop-up form** in Workbench and Events: `formDialog` in Workbench's `kit.js`.
- **"Are you sure?":** `await ask({ title, text, ok, danger })` in [`shared/ask.js`](../../shared/ask.js), never the browser's own
  `confirm()`, `alert()` or `prompt()` (`tests/askPopups.test.mjs` refuses them).
  - The title is the question; the button says what happens ("Delete comment", "Withdraw request"), never "OK".
  - Deleting, throwing away or ending something: `danger: true` (red button, and the cursor starts on Cancel). With a box for
    an optional reason, Enter in the box does nothing; the button or Ctrl+Enter goes ahead.
  - Keep it for what can't be undone or surprises someone else. For the rest, do it and offer Undo.
- **Comments and sponsor notes:** Enter posts, Shift+Enter starts a new line, with a short line by the box saying so (`orders/js/enterPosts.js`). On a
  touch keyboard Enter is a new line. Every other long text box keeps Enter as a new line.
  - A wrong value isn't a pop-up: say it next to the box. After the `await`, `event.currentTarget` is gone.
  - Only "close or reload this tab with unsaved changes?" stays the browser's: browsers allow nothing else there.

## Saying what happened
- **Done:** `toast('Saved')` in [`shared/toast.js`](../../shared/toast.js), with **Undo** wherever it can be undone. Prefer
  Undo to asking first.
- **Went wrong:** `errorBox(err)` next to what failed, in plain words: what happened, and what to do now.
- **Didn't load:** never show it as "nothing here", a zero or a total. If the page can do without it, wrap the read in
  `softReads()` (`orders/js/ui.js`) and put `note()` near the top, which says what's missing. If it's money, a check for
  duplicates, or text that gets saved back, let it fail. To test it: `localStorage['sg-fake-fail'] = 'table_or_function'`.
- **Deleted things** can be put back for 90 days (Recently deleted). Say so.
- **Signed out, here or in another tab:** every open page is cleared and says "You signed out", with a Sign in button that
  comes back to that page. Someone else signed in in another tab: cleared and locked too. Both are `shared/person-lock.js`. A
  page that makes its own start-up uses the one connection (`orders/js/supabase.js`) and calls `pageFor(user?.id)`;
  `tools/new-app.mjs` does both, and `tests/signedOutPages.test.mjs` fails for a page that doesn't.
- **Sign out** is `signOut(sb)` from `shared/sign-out.js`, in every app: it also works while the server is down. Something in
  localStorage that says anything about the team or its work has its name in `shared/forget.js`, which takes it away.

## Staying where you are
An action doesn't mean the person is finished. After a save, a comment, an approval or a tick, the page stays: same scroll,
open sections, filters and half-typed text. It closes or moves on only when they say so, or when the thing itself is gone.
- `rerender()` does this by itself ([`keepPlace.js`](../../orders/js/keepPlace.js)), and Back returns to the same spot in a
  list. Don't scroll to the top after a save: the message is a toast, seen from anywhere.
- A box that can be half filled in gets a `data-typing` name with the record's id in it
  ([`keepTyping.js`](../../orders/js/keepTyping.js)); after saving it, `typed(name)`.
- Esc, Cancel or Back on a half-filled pop-up asks first; an untouched one closes at once. Every `<dialog>` does this by itself
  ([`half-filled.js`](../../shared/half-filled.js)) when its Cancel button has `data-cancel`.
- Filters, a search and "Show more" live in the address or in the module, not in a variable inside the view.

## Record pages (a request, a part, an event, an item)
The same three parts are ready for any app: watching ([`watch.js`](../../orders/js/watch.js)), Activity with comments
([`activity.js`](../../orders/js/activity.js)) and Related records ([`related.js`](../../orders/js/related.js),
[integrations.md](../integrations.md)). Every record has its own address, so it can be copied and sent.

## Phones and keyboards
- Look at 375 px wide. Nothing may scroll sideways except a table or a tab row; buttons people tap are at least 38 px high.
- Everything clickable works with the keyboard and shows focus; an icon-only button has an `aria-label`.

## Settings

- `shared/settings-list.js` is the one list of everything people can change, in every app: name, one line, address and the
  spot on the page, who may change it, and the words people would type for it. New settings page, or a setting that moved?
  Change it there. `tests/settingsList.test.mjs` fails when a page is missing or an address or spot doesn't exist.
- `shared/find-words.js` is the search over a short list: everyday words, beginnings of words, small typing mistakes, any order.
- `orders/js/findBox.js` is the search box with suggestions under it. `shared/spot.js` marks the place an address ending in
  `?spot=<id>` points at.
- A settings page is rows (`orders/js/setRows.js`): the name and one short line on the left, the control on the right, in
  named groups. The longer explanation goes behind the small "?" (`help`). On / off is `setSwitch`; a text box is `wide`.
- "Where this shows" on a settings page comes from the entry's `shows` in the list (`showsLine`). The other way, a page has at
  most one button to its settings (`settingsButton`), seen only by whoever may change them.
- A new permission also gets everyday words in `PERMISSION_WORDS` (`orders/js/whoCan.js`), for "Who can do this?" on
  Roles & permissions. `tests/whoCan.test.mjs` fails without them, and checks the answers against the database.

## Words
Written for a student who joined last week. Short sentences, no database words, sentence case, buttons that say what they
do ("Add sponsor", not "Submit"). The brand is one.solar, lowercase. Workbench has **Spaces** and **items**.
