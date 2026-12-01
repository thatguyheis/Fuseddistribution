# Check Your AI Voice Against the Script. A Flag Means Listen, Not Redo.

Our AI check once said the voice added seven words to the end of a line: "Thank you. Thank you for your message." I never wrote that. When I measured the audio, those seven words shared about a quarter of a second that was almost silent. The checker made them up.

That one flag taught me the most useful rule for working with an AI voice. A check that compares the voice to the script is worth running on every line. But a flag only tells you where to listen. It is not proof the voice got it wrong.

## How our voice check works

Every short video I make uses an AI voice reading my script, a clone of my own voice that runs on a Mac in the office. The script is plain text, one line per take. That text is the answer key.

After a line is voiced, a second AI tool called Whisper listens to the take and writes down what it heard, with the start and end time of every word. Then the take gets checked against the script, one word at a time. Anything extra, missing or different gets flagged. So does a long pause, or the same word twice at the end.

A flagged line goes back for another take. The old take is kept with a "rejected" name, so I can go back later and see what went wrong.

## One week of flags

I went back through one week of reels, November 23 to 29, 2026, and pulled every rejected take with a short script. Here's the summary line it printed:

![The count from one week of reels](images/count.jpg "14 reels, 144 lines, 22 rejected takes on 18 lines. November 23 to 29, 2026.")

So 144 lines were voiced and checked, and 18 of them were sent back at least once. Some needed two retries, which is why there are 22 rejected takes.

Some flags were a single word. One transcript heard "date" as "day." Another heard "send" as "sent." And one heard a quilt where my script said a quote:

![Script versus what the checker heard](images/quilt.jpg "Reel T-24, line 5, take 1. The transcript heard quilt where the script said quote.")

I can't tell you from the files alone whether the voice said "quilt" or the transcriber misheard it. That's the point. The flag can't tell me either. Only a listen can.

## The flag that was the checker

Here's the take from the opening of this post. The script ended with "No alert. No message." The transcript went on for seven more words.

![The script line and the transcript of take 1](images/compare.jpg "Reel T-18, line 4, take 1, November 25, 2026.")

Whisper writes down a time for every word, so I measured how loud the audio was under each one. The last real word, "message," sits at about minus 16 on the loudness scale, which is normal speech for these files. The seven extra words all fall between 4.24 and 4.46 seconds. Four of them have no length at all, and the loudest is around minus 31. That is a small sound after the line, not a sentence.

![Loudness under each word](images/energy.jpg "Measured from the saved take. Seven heard words in 0.22 seconds.")

The waveform shows it plainly. The voice finishes, and then there's a small blip where the transcript put a whole polite sign off.

![Waveform of the rejected take](images/wave.jpg "The red band is where the transcript heard seven extra words.")

It wasn't a one time thing. Another rejected take, on a line about sources, has a transcript that ends with "We'll see you in the next one." Most of those words also have no length. Near silence at the end of a take seems to be where the checker is weakest.

## What I do with a flag now

If the checker were always right, I could redo every flagged line and move on. If it were always wrong, I could ignore it. It's neither, so the useful move sits in the middle:

1. **Run the check on every line.** It reads all 144 lines so I don't have to listen to all 144.
2. **Play back only the flagged lines,** at the exact time the flag points to.
3. **If you hear the problem, make a new take of that line only.** Keep the old one.
4. **If you hear nothing wrong, the checker misheard.** Note it, keep the take.
5. **Always listen to numbers, names and prices,** even when the check passes.

That last rule matters because the check can be wrong the other way too. On one line, the transcript heard "real hook" where the script said "reel hook," on two different takes. Those sound the same, so only a person who knows the script can settle it.

This is the same idea behind [checking names and numbers in Whisper transcripts](/blog/checking-names-and-numbers-in-whisper-transcripts/) and [why correct words can still give late captions](/blog/whisper-correct-words-late-captions/). The transcript is a draft of what was said. It's very good at pointing. It is not the final word.

It's also the same rule we use for writing. [The AI that writes a post doesn't get to grade it](/blog/ai-graded-its-own-work-wrong-article/), and a second AI checking the first still needs a person to settle the close calls.

## What this doesn't show

This is one week, one voice, one transcription tool, and 22 rejected takes. I didn't listen back to every rejected take while writing this, so I can't say how many flags were the voice and how many were the checker. The seven word example is clear from the measurements. The rest are a mix, and the honest answer is "listen to know."

## Get the SOPs

SOP 18 in my free pack is this voice check, step by step, with the rules for numbers and names. Read it on the [example AI SOPs page](/ai-sops/) or download the PDF from there.

## Sources and local evidence

- Rejected takes from our reels, November 23 to 29, 2026: 14 reels, 144 lines, 22 rejected takes on 18 lines. Counted by a script that reads the saved transcripts, run November 30, 2026.
- The seven word example: reel T-18, line 4, take 1, saved November 25, 2026. Word times from the Whisper transcript, loudness measured from the saved audio on November 30, 2026.
- The quilt example: reel T-24, line 5, take 1, saved November 29, 2026.

## Related

- [Checking names and numbers in Whisper transcripts](/blog/checking-names-and-numbers-in-whisper-transcripts/)
- [Whisper got the words right. Why are the captions still late?](/blog/whisper-correct-words-late-captions/)
- [Write down every AI mistake for a week](/blog/write-down-every-ai-mistake-for-a-week/)

Read next: [Our AI job had a five hour limit. It ran for twelve.](/blog/test-the-time-limit-on-your-ai-job/)
