# The apps tour

The apps tour is a short walk over your own screens that shows what apps are and how your bots use them. It points at the real buttons, one at a time, and waits while you use them: you open Calendar yourself, ask its bot, send a message that adds an event, and close the app again. It takes about a minute, and you can skip it at any step.

## When it shows

The tour shows once, after your welcome chat has finished. If you already used Mercbot before the tour came, it asks first: **New: apps. A 1-minute tour?**, with **Take the tour** and **Not now**. **Not now** counts as seen.

Once you finish or skip it, it doesn't show again, on any device or in any home. You can always take it again from Help (below).

## What it shows

The tour has six steps:

1. **What an app is**: a small program in your home that you open, and that your bots can use for you.
2. **One of many**: **BotApp Center** has more apps to add from **Get BotApps**, and the Builder makes a new one whenever you ask it in a chat.
3. **Open Calendar**: you open Calendar, from your Apps or with the card's **Open Calendar** button. Open apps then wait in a bar at the bottom of the page, so you can switch between them and your chats.
4. **Ask Planner**: Planner is Calendar's own bot. You press **Ask Planner** inside Calendar to chat with it there.
5. **Use it from any chat**: the tour puts a message in your chat's message box, "Add lunch with Sam to Calendar for tomorrow at 1pm". **Go to the message** takes you to it. You send it yourself, your bot adds the event, and the tour shows it in Calendar. This is the only message the tour asks you to send.
6. **Close it when you're done**: you close Calendar from the bar. Open apps stay in the bar until you close the last one, and then the bar goes.

## Taking it again

Open the account menu, then **Help and support** → **Take the apps tour**, or [take the apps tour now](/?tour=apps) from here: it opens in your home. A tour taken again this way changes nothing about when it shows: it simply runs once more.

## Moving through it

- **Next** moves on when there's nothing to wait for. A step that waits for you (opening Calendar, pressing **Ask Planner**, sending the message, closing the app) moves on by itself once you've done it.
- **Skip this step** moves past a step that waits, and **Skip tour** ends the tour.
- With a keyboard, each card takes the focus as it appears. **Enter** presses its main button, **Escape** ends the tour, and **Tab** reaches the rest of the page, including the button the card points at.
- A screen reader reads each card's title and words as it appears.
- On a phone the card sits at the bottom of the screen, above anything it points at there.

## If a step can't happen

- **No Calendar here**: if your home has no Calendar, the tour says so and offers **Open BotApp Center** or **Skip this step**, which also skips the steps that need Calendar.
- **Calendar didn't open**: if **Ask Planner** doesn't appear within 20 seconds, the tour says so. Open Calendar again from the bar, or skip the step.
- **Nothing in Calendar yet**: if no event has arrived a minute and a half after your message, the tour says your bot may still be working. It keeps watching, so the event still shows if it comes; or skip the step.
- **Your bot asks you something first**: if your bot answers your message with a question, the tour points at it and waits. Answer it, and the tour carries on; the minute and a half doesn't count the time the question was waiting.
- **No chat with a bot**: if the chat that's open has no bot, the tour asks you to open a chat with one, or skip the step.

## Questions

### Does the tour use AI?

Only for the message you send yourself in step 5, which your bot answers as it would any message. Everything else the tour does is on your own screens.

### Is the lunch with Sam real?

It's a real event in your Calendar, added by your bot. Remove it from Calendar like any other event if you don't want it.

## Related pages

- [Apps: what they are and when to use them](/help/apps)
- [Calendars in your apps](/help/apps-calendars)
- [Bots working with app data](/help/apps-bots)
- [Build an app with the Builder](/help/apps-builder)
