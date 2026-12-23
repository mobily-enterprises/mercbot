# Choose how fast Mercbot uses an app (Request pace)

Every app Mercbot uses for people (Gmail, Google Calendar, Google Contacts, Google Drive, Outlook, OneDrive, GitHub,
Notion, Todoist, Calendly and Sedna) limits how many requests it takes. Mercbot keeps each connected account's requests
to a share of that limit, its **Request pace**, from every bot, routine and server together, and waits whenever the app
asks it to. This guide covers choosing the pace, what each one means for each app, and what a bot says when a request
has to wait.

## Choose the pace

1. Open **Connect accounts** (Ctrl+Shift+M, or search for it) and open the app.
2. Under **Request pace**, each connected account has three choices: **Gentle**, **Normal** and **Fast**. Select one;
   it applies at once, to every bot and routine using that account.

Every account is **Normal** until someone chooses another, including every account connected before the setting
existed. Who may change the account chooses its pace: the person who added it, and the home's owners and admins (every
account is the home's). Everyone else sees the pace but can't change it.

- **Gentle** uses a tenth of what the app allows. Choose it when the app's account is also used by other programs, such
  as a Sedna organisation's other integrations.
- **Normal** (the default) uses four tenths: enough that an ordinary bot step never waits.
- **Fast** uses nine tenths: close to the app's limit, never over it. Choose it only when Mercbot is the account's main
  user and bots need to read a lot quickly.

Half of a pace's share may go at once (a search and the messages it found); the rest is spread evenly, so Mercbot never
sends more than its share in any stretch of the app's own window.

## What each pace means for each app

What each app publishes as its limit for one account, and what each pace sends at most:

| App | The app's limit | Gentle | Normal | Fast |
| --- | --- | --- | --- | --- |
| Sedna | 100 a second, per credential or address | 10 a second | 40 a second | 90 a second |
| Gmail | 300 reads a minute (6,000 quota units) | 30 a minute | 120 a minute | 270 a minute |
| Google Calendar | 600 a minute | 60 a minute | 240 a minute | 540 a minute |
| Google Contacts | none published; one a second is assumed | 6 a minute | 24 a minute | 54 a minute |
| Google Drive | about 3,000 a minute (325,000 quota units) | 300 a minute | 1,200 a minute | 2,700 a minute |
| Outlook | 10,000 in 10 minutes | 1,000 in 10 minutes | 4,000 in 10 minutes | 9,000 in 10 minutes |
| OneDrive | 3,000 in 5 minutes | 300 in 5 minutes | 1,200 in 5 minutes | 2,700 in 5 minutes |
| GitHub | 5,000 an hour, shared with the person's other GitHub apps | 500 an hour | 2,000 an hour | 4,500 an hour |
| Notion | 180 a minute | 18 a minute | 72 a minute | 162 a minute |
| Todoist | 1,000 in 15 minutes | 100 in 15 minutes | 400 in 15 minutes | 900 in 15 minutes |
| Calendly | 50 a minute (free plan) | 5 a minute | 20 a minute | 45 a minute |

A single bot action usually takes one to a few requests: reading a Sedna message takes three to six, listing recent
Sedna mail up to fifteen or so, a Gmail search one plus one per message found. Sorting emails takes one or two however
many it sorts (up to 100 at a time), except Gmail's bin, one per email (up to 50 at a time), and a bot tidying a mailbox sorts by a search's words ("archive everything from the
shop still in the inbox") rather than looking at each email first: at Gentle, a tidy of a few searches and a few
hundred emails sorted takes a minute or two. At Gentle, Calendly and Google Contacts allow only a couple of actions a
minute, so keep them at Normal or faster if bots use them often.

## When a request has to wait

A request that can go within 20 seconds waits its turn, and the bot's working line says why: "*App* is slowing us
down…" or "Keeping to your Request pace for *App*…". A longer wait isn't waited: a bot, or a card, says which one it
is (in seconds, in minutes from two minutes, in hours from two hours), and nothing was sent or changed:

- **"Keeping to your Request pace for *App*: next request in *N* seconds. Nothing was done."** The account's own pace
  has no turn free sooner, because its bots and routines already used it. The app refused nothing: this is Mercbot
  keeping to the pace chosen above. Wait the time it names, or, if it happens often, choose a faster pace.
- **"*App* is busy: try again in *N* seconds. Nothing was done."** The app itself asked Mercbot to wait (it answered
  "too many requests"), for longer than a few seconds: Mercbot sends that account nothing more until the wait is over,
  from any bot or server. The app's own limit is reached, often by other programs using the same account: a faster pace
  doesn't help; choose a slower one if it happens often.

A wait of a few seconds that the app asks for is waited out once, without saying anything. A routine that meets either
reads the same new mail again on its next run, so nothing is skipped.

## What Colleague can do

Colleague can explain the paces and both messages and open Connect accounts on the app. The person selects the pace
themselves.
