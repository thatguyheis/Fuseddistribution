# AI Meeting Notes That Say Who Does What by When

Meeting notes have one job: tell each person what they agreed to do and by when. I gave our AI a short meeting transcript and asked it for a summary of the meeting. The facts were right. The owners and the dates were there too, but buried in three paragraphs of recap.

Then I asked again with a different prompt. Same transcript, same model, same settings. This time I got two short lists: what was decided, and who does what by when, with a quote from the transcript under each line. I could read it in five seconds. This works on the same idea as [a checked summary of your own document](/blog/summarize-your-own-document-with-ai/): ask for the format you need, and ask for proof.

## The meeting

I wrote a short teaching transcript for this test. It's a made up shop meeting with three people: Dana, Luis and Priya. They talk about three things. Photos for a spring catalog, the shipping price on big tables, and a newsletter that's late.

![The teaching transcript](images/transcript.jpg "A meeting I wrote for this test. The shop and the people are made up.")

Two things got decided. The catalog files go to the printer on the 12th, and the shipping price becomes 109. One thing did not get decided: the newsletter. Dana says they'll come back to it next week.

## Prompt one: "Summarize this meeting."

I ran both prompts on Gemma, a small model on our own Mac, at temperature 0. That setting makes the model give the same answer each time, so I could run it twice and compare. Both runs matched word for word.

![The plain summary](images/plain.jpg "Gemma E2B on our Mac, temperature 0, November 28, 2026. Owners and dates highlighted by me.")

The plain summary got the facts right. It said Priya would reshoot the photos Thursday morning, Dana would send the files on the 12th, and Luis would change the price by Wednesday. It also caught that the newsletter was put off.

The problem is where those facts sit. Each owner and each date is inside a sentence, in the middle of a paragraph. If you're Luis, you have to read the whole thing to find the one line that's yours. If you're the person following up next week, you have to rebuild the task list yourself.

## Prompt two: decisions, owners, dates, and a quote

The second prompt asked for two short lists. First, decisions. Second, action items, each with the task, the owner and the due date. Then one more rule: after each line, quote the words from the transcript it came from, and don't add anything that isn't in the transcript.

![The second prompt](images/prompt.jpg "The second prompt. Same transcript, same model, same settings.")

Here's what came back, unedited:

![The decisions and action items reply](images/owners.jpg "Gemma E2B on our Mac, temperature 0, November 28, 2026.")

Three tasks, three owners, three dates. Dana sends the files on the 12th. Priya gets the photos to Dana by Friday. Luis changes the shipping price on the website on Wednesday.

## The line that needed the quote

One task wasn't clean. It said Luis should change the shipping price "from 89 to 119 to 109." That's three numbers for one price. If you only read the task line, you can't tell which number is the new price.

The quote settled it. The decisions list had Dana's words from the transcript: "Let's do 109." That's why I ask for the quote. It costs one extra line per item, and it lets you check the AI against what was said without reading the whole transcript again. The same habit helped when [the link was real but the AI claim was still wrong](/blog/ai-citations-check-source-supports-claim/).

## What the lists left out

The newsletter isn't in either list. That's correct. Nobody decided anything about it, and nobody owns it. But if the notes only show decisions and tasks, the newsletter falls off the page, and next week nobody remembers it was supposed to come back.

So now I add a third list to the prompt: open questions. Anything raised that wasn't decided, with who raised it. It's the same step as SOP 11: ask for a list of anything the document doesn't answer.

## The prompt I use now

Copy this and paste your transcript under it:

1. Decisions: what was decided.
2. Action items: the task, the owner and the due date. If no date was said, write "no date."
3. Open questions: anything raised but not decided, and who raised it.
4. After each line, quote the words from the transcript it came from. Don't add anything that isn't in the transcript.

Then do two checks before you send the notes:

- **Read every task line that has a number in it.** Prices, quantities and dates are where a model mixes things up, like "from 89 to 119 to 109."
- **Check that every owner is a real person who was in the meeting.** If a task says "the team" or has no owner, it isn't a task yet.

## What this test doesn't show

One made up meeting, one small model, two runs with the same settings. A bigger cloud model might write a cleaner plain summary. A messy real meeting with people talking over each other will be harder than a tidy transcript. And a transcript from a recording tool can get names wrong before the AI ever sees it. The point here isn't that one model is good or bad. It's that the prompt decides the format, and the format decides whether anyone acts on the notes.

## Get the SOPs

SOP 11 in my free pack covers summarizing a document you own: ask for the exact lines the summary relied on, ask for what the document doesn't answer, and spot check three points against the original. Read it on the [example AI SOPs page](/ai-sops/) or download the PDF from there.

## Sources and local evidence

- Local test, November 28, 2026, 11:57 PM Pacific: Gemma E2B (GPU) on our Mac through LiteRT, temperature 0, max 500 tokens. Two prompts on the same teaching transcript, run twice with identical results. Raw requests and replies saved.
- The transcript is a teaching example I wrote. The shop and the people in it are made up.

## Related

- [Create a checked summary of your own document with AI](/blog/summarize-your-own-document-with-ai/)
- [The link was real. The AI claim was still wrong.](/blog/ai-citations-check-source-supports-claim/)
- [Draft a customer email with AI, then review it](/blog/draft-a-customer-email-with-ai-and-review-before-sending/)

Read next: [Write down every AI mistake for a week](/blog/write-down-every-ai-mistake-for-a-week/)
