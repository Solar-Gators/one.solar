# 18. What people buy at a competition is a request that's already paid

*December 2026*

**Why:** At the track people buy things in a hurry with their own money. They need a form of a few seconds, and the Treasurer needs to know who is owed what. A second list of money beside the requests would have to be added to every total, and would one day be counted twice or not at all.

**What it means**
- A purchase on a trip (`finance_trips`, 172) is a row of `requests` with `already_paid` and `trip_id`. It isn't a `finance_purchases` row: those have no person, approval, history, receipt or paid back.
- Anyone on the team can add one. Nobody approves it until the amount the Treasurer set for the trip is used up; after that a Chief Engineer or the Treasurer does.
- Members see their own purchases only, and are never told the amounts behind "Waiting for approval".
- Nobody is marked paid back without a receipt.
- It shows only while a trip is open. It isn't a daily tool.
