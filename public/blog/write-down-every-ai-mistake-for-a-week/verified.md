# Write Down Every AI Mistake for a Week. The Repeats Tell You What to Fix.

For one week, write down every mistake your AI makes. Not to complain about the tool. To find the mistakes that happen twice, because a mistake that repeats means a rule is missing, and a missing rule is something you can fix.

I did this for the first week of our nightly AI work, November 23 to 28. Our AI builds a blog post and a short video each night, and each night it writes a report of what went right and what went wrong. I went through those reports and logged every AI mistake they record. There were six. Two of them were the same mistake, and that's the one that changed how we work.

## What the log looks like

Each row has the same columns: the date, the task, the tool, what went wrong, and the fix. A last column says whether a written procedure got updated because of it.

![The mistake log for the week](images/log.jpg "Built from our nightly reports, November 23 to 28, 2026. Red rows are the repeat.")

One honest note. I didn't keep this log live during the week. I built it at the end from the dated reports, and every row points to the report it came from. A live log is better, because you write the mistake down while you still remember the details. But the reports were good enough to show the pattern.

## Some mistakes are small

Our local model, a small AI that runs on a Mac in the office, said 17 times 24 is 372. The answer is 408. I wrote that one up in [I asked our AI "are you sure?" It said yes and changed its answer](/blog/are-you-sure-flips-the-ai-answer/).

Another one: we asked the same small model for the latest release of a video tool called FFmpeg. It couldn't give it. The release page had the answer in one line. And a third: when we swapped a customer's details for placeholders before sending a message to the AI, the reply told the customer to call their own phone number.

Each of those got a fix on the day. Check the math. Check the date and the source. Read the reply before you put the names back. None of them happened twice, so none of them needed a new rule.

## One was big

On November 23, the nightly AI job we ran at the time copied an older post's folder into all three of that night's new posts. Then it reviewed its own work and passed it with a score of 90. The review was checking the wrong article.

That one got a big fix. The job was paused, the posts were rebuilt, and the AI that writes a post no longer grades its own work. That story is in [our AI graded its own work, and it was the wrong article](/blog/ai-graded-its-own-work-wrong-article/).

## The repeat was the useful part

The most useful thing in the log wasn't the biggest mistake. It was a repeat.

Twice that week, our AI wrote the opening line of a video, the hook, before it checked the evidence. Both times the evidence proved the hook wrong.

- **November 24.** The hook said an automation had "stopped posting." The logs showed it stopped the GitHub backup. Posting was fine. That one became [the automation that failed quietly](/blog/the-automation-that-failed-quietly/).
- **November 25.** The hook said asking "are you sure?" makes an AI change a right answer. The test said otherwise: 9 right answers, and 0 of them changed.

Both times the AI caught it before anything went out, and the hook got rewritten to match the evidence. So no harm was done. But a mistake that happens twice in one week isn't bad luck. It means the instructions allowed it.

And it happened a third time while I was writing this log. The plan for a video about meeting notes had a hook that said AI summaries miss the owners and dates. The test showed they weren't missing, they were buried. Same mistake, third time.

## So we added a rule

Our AI reads the same one page instruction file every night before it starts. Step 3 of that file is about evidence. We added one sentence to it.

![The rule added to our nightly instructions](images/rule.jpg "Step 3 of the instruction file our AI reads every night, changed November 28, 2026.")

"Check the evidence, then write or confirm the hook." If the evidence disagrees with a planned hook, use the other hook option or the real result, and flag it in the report.

That's the whole fix. One sentence, in the place the AI reads before it does the work. A fix that lives in a chat conversation is gone the next day. A fix that lives in the instructions runs every night.

## How to run your own week

You don't need any special tool. A shared sheet works.

1. **Make six columns:** date, task, tool, what went wrong, fix, procedure updated.
2. **Add a row every time an AI draft needs a real correction.** Not typos you'd fix anyway. Wrong facts, wrong numbers, wrong customer, wrong tone, made up sources.
3. **At the end of the week, read it once, looking only for repeats.** Same task, same kind of mistake.
4. **For every repeat, write one rule** and put it where the work starts: the prompt you reuse, the checklist, the written procedure.
5. **Write the date of the change** next to the rule, so you know when it started.

Fifteen minutes on a Friday is enough. Most rows will be one offs. The repeats are the ones that pay for the time.

## What this log doesn't show

Six rows, one week, one business, and the log was built from reports instead of kept live. The reports only record the mistakes someone noticed. A mistake nobody caught isn't in here, so treat the count as a floor.

## Get the SOPs

SOP 12 in my free pack is this weekly log, with the columns already set up and the three steps for reading it. Read it on the [example AI SOPs page](/ai-sops/) or download the PDF from there.

## Sources and local evidence

- Our mistake log for November 23 to 28, 2026, built from these dated records: the November 23 automation audit, and the nightly reports for November 24, 25 and 26.
- The 17 times 24 test: local Gemma E2B, temperature 0, November 25, 2026. Raw runs saved.
- The rule change: step 3 of our nightly instruction file, changed November 28, 2026, with a dated backup of the old version.

## Related

- [Our AI graded its own work. It was the wrong article.](/blog/ai-graded-its-own-work-wrong-article/)
- [I asked our AI "are you sure?" It said yes and changed its answer](/blog/are-you-sure-flips-the-ai-answer/)
- [Our automation stopped backing up for three days. Nothing told us.](/blog/the-automation-that-failed-quietly/)

Read next: [AI meeting notes that say who does what by when](/blog/ai-meeting-notes-that-are-useful/)
