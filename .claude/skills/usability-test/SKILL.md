---
name: usability-test
description: Run the usability test of one.solar, in which inexpensive AI testers who have never seen the site try everyday goals on a made-up team, and report what stopped them. Use before a bigger release, after a page was changed a lot, or when somebody asks whether the site is easy to use.
---

# Usability test

How the parts look, and how to write a goal: [tools/usability/README.md](../../../tools/usability/README.md). Everything runs on this
computer with made-up data; nothing touches the live site. A run is private (pictures): never commit it.

1. **Choose.** `node tools/usability/run.mjs goals` lists the goals. A small run: the goals of the apps that changed. A big one: all with
   priority 1. Two testers for each goal tell a stumble from a problem.
   `node tools/usability/run.mjs prepare --app=Orders --testers=2` (or `--goals=a,b`; `--layout=laptop`) prints a prompt file for each tester.
2. **Goals still work?** `node tools/usability/run.mjs par <goal>` does the shortest way. If that fails, the site changed: mend the goal's
   `par` first, or the testers are blamed for it.
3. **Start the hands** in the background: `node tools/usability/run.mjs serve --run=<folder>`. Wait for "The hands are ready".
4. **Start the testers**, at most 3 at a time: the `first-time-user` agent (or a general agent with the model `haiku`), with exactly this
   prompt: `Read <the prompt.md> and do what it says.` No hint, no word about the site, no goal in your own words. Don't help one that is
   stuck. Wait for a tester to finish before you start the next. One that ended without `done` or `give-up`: `node <the hands> t03 give-up 'stopped'`, or its
   result isn't kept.
5. **Check:** `node tools/usability/run.mjs check --run=<folder> --transcripts=<the session's subagents folder>`. The database says who
   got there. A tester who used anything but the hands is marked and doesn't count.
6. **Measure:** `node tools/usability/run.mjs measure --run=<folder>` counts, and lists signs (clicks that did nothing, errors, things too small…).
7. **Write the findings** to `<folder>/findings.json`, from the steps (`testers/t03/steps.jsonl`), the pictures and the testers' last words:

   ```json
   [{ "id": "draft-looks-sent", "title": "A draft looks as if it had been sent", "severity": "wrong", "kind": "look", "app": "Orders", "where": "the order's page",
      "testers": ["t03", "t07"], "steps": ["Open the draft Spare fuses", "Change the amount and go back"], "pictures": ["t03/007.jpg#120,40,90,30"],
      "why": "Nothing says that it still waits for you.", "suggestion": "Say \"Not sent yet\" beside the title.", "replayed": true }]
   ```

   - One cause is one finding, however many met it. `severity`: `blocks` (can't reach the goal), `wrong` (a wrong result without noticing),
     `detour` (much longer than needed), `small`. `kind`: `bug` (can be fixed as it is) or `look` (changes how a page looks or reads: needs a yes).
   - A picture's `#left,top,width,height` marks the spot. `notes.json` (`{ "well": ["…"], "cannot": ["…"] }`): what went well, what this run can't tell.
   - Something one person could see that they may not doesn't belong in the report: tell the owner alone.
   - **Play it back** before you believe it: `node tools/usability/run.mjs replay t03 --run=<folder> --stop=7`, and look at the pictures. `replayed: true`
     when the fault is there again, `false` when it isn't. A tester's clumsiness is not a finding: it counts when two or more trip in the
     same place, or when the replay shows a real fault. On phones only what can't be done counts, not what is cramped.
   - A suggestion keeps to [docs/design/ui-standards.md](../../../docs/design/ui-standards.md) and the shared parts in [docs/look.md](../../../docs/look.md). Leave out what
     [docs/decisions/](../../../docs/decisions/README.md) settled.
8. **Report:** `node tools/usability/run.mjs report --run=<folder>` writes `report.html` (everything inside) and compares with the last accepted run.
9. **Stop the hands** (the background task). They also stop by themselves after 40 quiet minutes.
10. **Accepted by the person?** `node tools/usability/run.mjs baseline --run=<folder>` makes it what the next run is compared with; commit `baseline.json`.

A finding never becomes a change by itself: show the report and let the person choose (skill `ui-proposal` for anything visible).
One tester takes 2 to 6 minutes and about 0.6 GB; the browser and the site 0.7 GB more.
