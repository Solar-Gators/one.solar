# 1. The database protects itself

*From the start*

**Why:** The website is public code that runs in anyone's browser, so nothing it does can be trusted.

**What it means**
- Every read is filtered by row-level security. Every change goes through a database function that checks permissions.
- Pages hide buttons people can't use. That is a courtesy, never the protection.
- Test what each role is refused, in the database.
