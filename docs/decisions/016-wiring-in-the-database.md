# 16. The car's wiring is kept in one.solar, and editing it needs access

*December 2026*

**Why:** GatorWire kept the team's project in a separate GitHub repository. Everyone needed a token of their own to edit it,
anyone with one could change everything, and the repository was public.

**What it means**
- Each car is a project in the database. Everyone on the team can look at it with their one.solar sign-in.
- Nobody can edit just by being on the team. The Chief Engineers and leads of the divisions that look after the wiring can,
  while they hold that role, and they give access to others. Admins can too, so there is always somebody.
- Those divisions are a setting, not names in the code. One list of people with access covers every car.
- Trying to change something without access changes nothing and offers to ask. The request goes to an Inbox, not to email.
- Real wiring never goes into this repository: tests and practice use a made-up car.

**What else we looked at**
- *Keeping GitHub and hiding the token:* a page can't keep a secret, so everyone would have shared one key.
- *Letting people edit and holding their changes until someone approves:* more to build and to explain, and the copies drift apart.
- *A list of people for each car:* more to keep up. A finished car is locked instead.
