# 19. Push notifications, on for the team, and each person turns them on for their own devices

*December 2026. Replaces [14](014-no-push-notifications.md).*

**Why:** Email is read late and Teams is often closed. A push reaches someone at the shop in the minute it matters: a shift that moved, an event about to start, a request waiting for them.

**What it means**
- On for the team from the day they came (January 2027), with requests to approve, event reminders and shifts ticked. Nobody gets one until they press **Turn on** on a phone or computer of their own. The switch in Admin → Notifications turns all of it off.
- Every kind of message can go out by email, Teams and push, each ticked by itself in Admin → Notifications and again by each person. A new kind of message gets all three, and its words in `push_kinds()` and `PUSH_TEXTS`.
- A push may show on a locked screen. It can only use the words on its kind's list: never an amount, a reason or a comment, and nothing about an evaluation except "You have an update". An item in a Space only some people may open is "You have an update in Workbench".
- Just before one goes out the database asks again whether it's still true and whether the person may still see it (`push_why_not`). Whether it's still true is one function for email, Teams and push (`notification_untrue`, 190): a new kind of message gets its check there.
- A person adds only their own phones and computers, at most ten, and nobody else can see them. Signing out, leaving the team or someone else signing in there ends it, and so do 60 days without opening one.solar there.
- People are asked once, where it helps (after "Going", taking a shift, a first request to approve), never on the first page of a visit. A card they leave alone doesn't come back in that browser.
- There are no quiet hours: phones have their own.
- The key that signs the messages is made by the sender and stays in the database (`push_keys`). Nobody copies it. If it's replaced, each device takes the new one by itself the next time one.solar is open on it.
