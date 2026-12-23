# 7. Sponsors keeps its own tables

*December 2026*

**Why:** In November the plan was to move Sponsors onto Workbench's tables. Sponsor cards are tied to seasons, income and Finances, so moving them risked the money figures for little gain.

**What it means**
- Sponsors stays on `sponsor_…` tables.
- It should share comments, mentions and saved views with the other apps instead of keeping its own versions.
- This replaces the November decision.
