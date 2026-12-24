# The bots' computer and connected accounts

Bots do much of their work in two places. The first is the chat's computer: each chat has one, a small desktop with a web browser and office apps, where the bot that leads the chat can open websites, fill in forms and work on documents. You can watch it live, and take over when a step needs you. The second is your connected accounts: Gmail, Outlook, Google Calendar, Google Drive, OneDrive, Google Contacts and GitHub, which bots reach directly once you've signed in to them in **Connect accounts**. This page explains both: how the computer works, which bot uses it, when it sleeps, what to do when a bot hands you the screen, and how to connect, check and limit your apps.

## The computer your bots use

Each chat has one computer, "This chat's computer", used by the bot that leads the chat (see [The chat's leader](#the-chat-s-leader)). It's a small desktop that runs where Mercbot runs (on your own copy, the computer Mercbot is installed on), not on the device you're using:

- a top bar with "Mercbot", the open windows and a clock;
- a dock in the middle with **Browser** and the office apps for documents, spreadsheets, slides and PDFs (right-click the desktop for the same list);
- windows that open full size, with red, yellow and green buttons on the left.

The computer belongs to the chat. Everyone who can open the chat can watch it, take it over and use what's signed in on it, and the computer says so: "It belongs to this chat. The chat is public, so everyone in *your home* can watch it and use what's signed in on it.", or in a Private room or a private chat "It belongs to this chat. Only the chat's members can watch it and use what's signed in on it." Another chat's computer is a separate machine, with sign-ins of its own.

The computer can see the chat's folder and your home's, never one bot's own folder (see [Files, documents and pictures](/help/files)). Anything downloaded in its browser goes into the chat's folder. When a bot makes a document, you can open it from the file viewer with **Edit on computer**. The file opens in its app on the chat's computer, and you're put in control. **Edit on computer** isn't offered for files in a bot's own folder, which the computer can't see.

### What the computer is and isn't

- **It is** a real browser that keeps its sign-ins, so a bot can stay signed in to a website between tasks.
- **It is** a place where you and the bot can both work on the same screen.
- **It isn't** your own computer. It can't see your device's files, your other browser tabs or your passwords.
- **It isn't** a machine you install programs on, and it can't reach Mercbot's own folders.
- **It doesn't** do things only you can do, such as approving a sign-in on your phone, using a passkey or passing a bank's security check. The bot hands those steps to you.

### The chat's leader

One bot in each chat leads it: the first bot in the chat, or the one chosen in **Chat details**. Only the leader uses the chat's computer, for web pages, sign-ins, coding and being taught a task, and only the leader runs routines in that chat. Its computer's time is counted for it.

- **Who leads.** In **Chat details**, the leader is listed first among the bots, marked "· leads this chat".
- **Choosing another.** Anyone who may invite bots to the chat can select the star beside another bot, **Make *Chef* leader**. The chat says so: "Chef leads this chat now: it uses the chat's computer and runs its routines."
- **When the leader leaves.** If the leader is taken out of the chat, archived or deleted, the next bot leads, with the same line in the chat.
- **Routines go to the leader.** Choosing a leader, or the leader leaving, moves the other bots' routines in that chat to the new leader, and the chat says which, for example "The routine "Morning news" runs as Chef now, as it leads this chat."
- **Other bots in the chat** ask the leader with an @mention when a step needs the computer.
- **A bot asked from another chat** doesn't join your chat or use its computer, though what it writes while it works shows in your chat, named with the bot that asked it (**Otto, asked by Scout**): it says in its answer what needs the computer.
- Bots joining or leaving never put the computer to sleep. Deleting the chat removes its computer.

## The command line

Every bot also has its own Linux command line, for work on files. Bots use it by themselves when a job calls for it; you just ask in plain words, for example "Make a GIF of the first five seconds of this video", "What does this scanned invoice say?" or "Give me monthly totals from this spreadsheet".

- **What's installed:** tools for video and audio, pictures, reading scanned pages (in English, French, German, Italian, Spanish and Portuguese), PDFs, converting documents, data and charts (Python with the usual data libraries), archives, programming (Node.js and Python, with git), and the office apps' own command-line versions.
- **What it can see:** only the bot's folders in that chat, a scratch space and a working folder. The scratch space is emptied after each command, or, for the bot that leads the chat while its computer is awake, when the computer goes to sleep.
- **Bots clean up after themselves:** a bot keeps its in-between files in its own working folder, which lasts from one command to the next, and through every round of a longer task, then empties itself when the job is done (anything left there is swept away after 7 days). You never see it: only the results the bot made for you show up in your files and under its reply. A reply that makes or changes more than three files in your folders goes back to the bot once, to keep only what you asked for. It can't see Mercbot itself, other chats or other people's files. Files in the folders are never started as programs, even ones downloaded or uploaded; scripts are run through Python, Node or bash.
- **The internet:** commands reach public websites and services, as the browser does: for example to copy a public project from GitHub, download a file or install a package the job needs. They never reach private networks, Mercbot's own servers or email servers. Anything a command installs lasts only for that command; what it saves in the folders stays.
- **Internet limits:** one command may download 2 GB and upload 200 MB, a bot may open 120 new connections a minute, and a home's commands may use 20 GB a day in all (UTC days). A copy of Mercbot may set other limits. A command that goes past one has its connections ended or refused, and its output ends with the reason, which the bot reads and you see with the command: for example "slow down, try again in 30 s", or when the home's internet starts again at midnight UTC. **Settings** → **Spending** shows how much of today's the home has used.
- **Limits:** each command has limits on time, memory and file size. A command that takes more than two minutes carries on in the background, for up to 30 minutes, and the bot tells you when it's done.
- **You can see what it ran:** a line in the chat, such as "Ran 3 commands: Making the GIF", opens to show each command and its output.
- **The Terminal:** while the chat's computer is awake, the Terminal on its dock shows the leader's commands live in its top half, each with its output and then its exit code. In the bottom half you can type your own commands, on the same folders, with the same tools, internet and limits. Select **Take over** in the live view to type. A command the bot started keeps running if the computer goes to sleep.
- **The home's tables:** a bot's command can export, import and change many records with `mercbot-data`, with the same access and the same checks as the bot's own tools (see [Bots changing many records at once](/help/apps-data#bots-changing-many-records-at-once)). Such a command runs on its own rather than in the Terminal, works only while it runs, and nobody else's command or shell can use it; one command may write up to 20,000 rows and send up to 60 requests a minute.
- **Asked by another bot:** when one bot works for another, it can read but not change the chat's files or the home's, by a command or any other way (moving a file, saving a page or a picture), and its commands have no `mercbot-data`.
- **GitHub:** with your permission on its card, a command can push a branch to one of your repositories and open a pull request. See [Pushing code from a bot's command line](#pushing-code-from-a-bot-s-command-line). Work another bot asked for never signs in to GitHub.

## Coding with your own coding account

For coding work on a project in the chat's files, such as a website or an app in a folder, the bot that leads the chat can hand the job to a coding tool on the chat's computer: **Claude Code** or **Codex**. The tool works with your own account, never one Mercbot shares or sells, so what it uses is billed to that account by its maker, not by Mercbot. A bot hands work to it only when you ask, in any chat, never in a routine, a task from an app or work another bot asked for. The tool is signed in on the chat's computer, so everyone who can open the chat can use it: sign in from your private chat with the bot to keep it yours alone.

1. **Connect your own coding account, once.** Ask the bot, or it offers when a coding job comes up. It opens the tool's sign-in in a window on the chat's computer and posts a **Your turn** card. Select **Take over** and sign in with your own Claude (or ChatGPT) account. Codex also shows a code you can enter on your own phone or computer instead. Select **I'm done** when you've finished. The sign-in stays on this chat's computer, kept with its browser's sign-ins, where only the coding tool reads it, and it's listed under **Signed in on it** as the tool's name followed by "(coding)".
2. **Ask for the work.** The bot writes a brief (the problem, the outcome you want and anything not to change) and starts the tool in the project's folder. A **Claude Code started working** (or **Codex started working**) line opens to show the brief.
3. **Watch it if you like.** The tool works in a window on the chat's computer, so you can follow it in the live view.
4. **The bot reports.** When the tool finishes, the bot checks what changed in the folder and tells you what was done and what's left. The changes stay in the folder for you to review. The bot tells the tool not to push, merge, publish or delete anything, but it can reach the internet, so check what changed before you use it.

**What the tool can reach.** Each job, and each sign-in, runs in a fenced-in space of its own on the chat's computer, made for it and removed when it ends. The tool sees only the project's folder and its own sign-in: not the chat's other files, the computer's browser or the sites signed in there. It reaches the internet, to install packages or fetch a public repository, but never the computer itself or Mercbot's servers.

One coding job runs at a time on each chat's computer, for up to two hours, and it's stopped if it uses more than 3 GB of memory. Ask the bot to stop it at any time. The computer stays awake while it works.

## Watch a bot work

You can see a bot's screen at any time, even while it's working.

1. Select the chat's name at the top of the chat (or press **Ctrl+Alt+B**) to open its details, then the **Computer** tab. In your chat with one bot, the **ⓘ** button opens the bot's card instead: its **Details** tab says "Uses this chat's computer", and **Open** there goes straight to the live view (step 3).
2. It shows one entry, "This chat's computer", with "Run by" and the bot that leads the chat, whether it's **Off**, **Starting…** (with its step) or **On**, with **Turn on** and **Turn off**, who has control, if anyone, and what's **Signed in on it**. A chat with no bots says "No bots in this chat, so its computer isn't used."
3. Select **Watch** for the live view. On a computer that's off, Mercbot asks first: **Turn it on to watch?** Then you'll see what it's doing, then the screen (see "While the computer starts" below).

The live view shows the computer's whole desktop: its tabs, address bar and windows. At the top it says "This chat's computer", with the bot that runs it and who can use it, such as "Run by Chef · It belongs to this chat. …". At the bottom it says **Watching**, so you can follow along without getting in the way. Press **Escape** to close it; closing the view doesn't stop the bot. **Turn off**, at the top, turns the computer off and closes the view.

To keep an eye on it while you chat, select **Watch small** on the **Computer** tab or under a bot's status line while it works, or **Make small** at the top of the live view. Drag the small window by its title to any corner, or select its title and use the arrow keys; it never covers the message box, and you can keep typing. It stays open while the bots work until you close it, and comes back when you return to the chat. The live view shrinks to a small window at the top right of the chat, still showing the screen, and you can type and use the rest of Mercbot as usual. Select the small window, or its expand button, to bring it back full size; its **X** closes it. If you have control, the bot keeps waiting while it's minimised. Only one computer is open at a time: opening another one puts the first away, handing it back if you had control.

You don't need to watch to know what happened. When a bot has used its browser, its reply ends with a screenshot of each page it worked on. Select one to see it full size. A page that turned out not to exist, or that the site answered with an error, isn't among them: the bot is told, and finds its way through the site's own links instead.

If the live view shows **Couldn't reach the screen**, select **Try again**.

### While the computer starts

An asleep computer takes a little while to start. The live view shows what it's doing as it happens, with a moving bar and the time since it began, for example "Starting the desktop… Step 3 of 4 · 0:42". Its steps are **Waking the computer**, **Starting its sandbox**, **Starting the desktop** and **Preparing its tools**; then **Connecting to the screen…** until the screen shows. If you reload the page, or open it on another device, it shows the same step and time.

The first start after Mercbot itself has started again (after an update, for example) is a cold start, which takes longer. The live view says so: "Starting this chat's computer from cold — this usually takes about 2 minutes.", with the time measured from recent cold starts, or "this can take a few minutes" until there are enough of them.

If it takes longer than that, it says **This is taking longer than usual.** and keeps showing the step it's on. Select **Retry** to start it again (if someone else already did, their retry is the one that runs), or **Report a problem**. If the computer doesn't start, the live view says why, in the computer's own words, with **Retry**.

If the live view can't reach the chat's computer at all, it tries again by itself a few times ("Couldn't connect to this chat's computer — trying again (attempt 2 of 6)"), then says **Couldn't connect to this chat's computer.** with **Retry**.

## Take over and hand back

### Take over yourself

Select **Take over**, on the chat's computer in the chat's details or at the bottom of the live view. The bottom bar says "You have control. Chef waits until you hand it back.", and your mouse and keyboard now work on the chat's computer. Anyone in the chat can take over and hand back; in a public room you can open but haven't joined, you watch, and join it first to take over ("Join this room to use its computer."). Whoever has control can always hand it back. While you have control, no bot acts on that computer: if the leader tries, it's told "Anna has control of this chat's computer." and waits. When you've finished, select **Hand back** or press **Escape**.

The chat shows a line when someone takes over ("Anna took over the chat's computer.") and when they hand back ("Anna handed the chat's computer back."). While someone else has control, the chat's details say so, for example "Anna has control of this chat's computer. You can still take it over, or hand it back to Chef." You can take it over from them ("Ben took over the chat's computer from Anna."), hand it back to the bot, or just watch.

### Paste text into it

While you have control, select **Paste** next to **Hand back** (in the small window, the clipboard icon in its title bar). Click where the text should go on the computer first. Your browser may ask once whether Mercbot can see what you copied. If it doesn't allow that (many phones don't), a **Paste into the computer** box opens: paste your text into it and select **Send**.

- In the computer's browser, your text goes in exactly as you copied it, every character, emoji included, up to 20,000 characters.
- In another window on the computer, such as the Terminal, the computer types it for you, up to 5,000 characters. It can type plain letters, digits, punctuation, line breaks and tabs. Accented letters (é, ñ), other alphabets and emoji can only be pasted into the browser: if your text has any, Mercbot tells you before typing anything. Select **Paste the rest** to type it without them, or **Cancel**.
- A longer paste says how long it is, for example "That's 23,481 characters; the most you can paste is 20,000.", and sends nothing.
- The chat shows a line saying how much you pasted, never what: "Anna pasted 1,234 characters into the computer."

### When a bot hands you the screen

Some steps only you can do: signing in with a passkey, approving on your phone, a bank check, or entering card details at a checkout. When a bot reaches one, it opens the right page and posts a **Your turn** card in the chat, labelled "This chat's computer", saying what to do and asking you to hand the screen back afterwards. The card is for the person whose message started the work; others in the chat see "Waiting for Anna".

1. Select **Take over** on the card. The live view opens with you in control.
2. Do the step, for example sign in.
3. Select **I'm done**. The bot checks the page and carries on.

If you'd rather not do it, select **Skip**. The bot hears that and works out what to do next. Either way, the card folds away to a one-line note, such as "Done · Sign in to `example.com`".

The computer's screen shows live in one place at a time. While the bot is working, it's under the bot's status line at the bottom of the chat, so you can watch it work however far the chat has moved on. When the bot stops, its newest **Your turn** card shows it again. Older cards fold to a one-line note you can open, and a new **Your turn** card from the same bot replaces its older ones, which then read "Replaced". Select the screen's name to open the live view.

While a hand-over is waiting, the chat's row in the sidebar turns amber and reads **Waiting for you:** followed by the task, so you can see it from any chat. The computer stays awake until you answer.

### Signing in to websites

Bots never ask for passwords, card numbers or codes in the chat. When a website needs a login, a bot tries these in order:

1. A login you gave it in your message for this task, such as a published test login.
2. A login saved in the home's vault for that site. Mercbot types it in; the bot never sees the password.
3. A secure form card in the chat, where you type the login (or a one-time code) yourself. Mercbot fills it into the page, and you can tick a box to save it to the home's vault.
4. Only then, a **Your turn** card so you can sign in on the screen yourself.

Once it's signed in, the chat says so in one line, naming the site: "Signed in to GitHub on this chat's computer. Everyone who can open this chat can use it." The sign-in stays on that computer, in this chat.

When a site emails you a sign-in or verification code, a bot signing in for you can fetch it itself, in any chat you ask in, as long as you've connected that mailbox (Gmail or Outlook). Mercbot looks only at mail that came in the last few minutes from the site the bot is signing in to: the bot never sees the code, and it never appears in the chat. A **Typed in the sign-in code from your email** line shows it happened. Only mailboxes you connected are used for this, never one someone else in the home connected. If no code turns up, for example because the site sent it by text message, the bot posts a secure form for you to type it in. It does the same in a routine or a task from an app, which run while you're away.

The code goes in by itself only on the pages the sign-in you asked for leads to. The bot starts that sign-in from the site's front page, or from an address you give it, and follows the site's own redirects, forms and buttons from there, including windows it opens, such as **Sign in with Google**. That lasts until the sign-in is done, or 10 minutes, or until the bot opens another address itself. On any other page, even one on the same site, such as a form someone published on docs.google.com, and for a code from another site the sign-in passes through, such as Google's own, the bot asks first: a card asks *Shall I type the sign-in code from `no-reply@example.com` into this page?* with the page's full address under it. Check the address is the site you meant to sign in to before you press **Go ahead**. If the page has moved on by then, nothing is typed.

The vault and the secure form are explained in [The vault: saved logins and secrets](/help/vault).

### Paying

Bots stop before paying, ordering, booking, sending, cancelling, posting or inviting, and ask you first. Card details are only ever typed on the shop's own checkout page, by you, after the bot hands you the screen. See [Approvals, safety and privacy](/help/approvals-and-privacy) for how asking first works.

## Sleeping, waking and resetting

A chat's computer wakes when its leader needs it, or when you watch it or take it over. It goes to sleep after five minutes with nothing happening, unless someone is watching it or a hand-over is waiting. If it falls asleep while you have the live view open, it wakes again. Once someone turns it off, nothing wakes it by itself until someone turns it on, or a bot needs it for its work.

**Typing.** A bot types a post, a message or any long text exactly as given, line breaks included, and checks what the box holds afterwards, so ask it to "paste this into the post" and it goes in whole.

**Uploading.** A bot can upload one of the chat's files to a website, such as a picture for a post or a document for a form, the way you'd choose it in the file picker. It can upload the chat's files and the home's, never anything else on the computer. To upload one of its own files, the bot copies it to the chat's files first.

**Waiting for your OK.** When a bot asks "Shall I go ahead?" before posting, sending or buying, the chat's computer stays awake with the page as it is, so when you say yes the step happens on that same page. If the computer has slept since, the bot doesn't press anything on a page that's been reloaded: it says so, and you can ask again.

**Tabs.** A bot can open several pages at once, each in a tab of its own, and leave them open for you: ask it to "open these for me" or "put the tabs back", then take over and they're all there. It can also switch between its tabs and close ones it no longer needs. Before a bot tells you which tabs are open, it reads them from its browser, and a reply that names tabs its browser didn't list goes back to the bot to correct before you see it.

Sleeping doesn't lose anything. When a computer sleeps, its browser is saved, sign-ins included, and so is which office apps were open on it. When it wakes, the browser comes back as it was, with every tab and window it had open, the bot carrying on in the tab it was using, and each office app opens again on the file it had open. This works even if it wakes up on a different server, or after Mercbot has been updated. Save your work in an app before you leave it: changes you hadn't saved aren't kept.

Computers share the servers they run on. If every computer on a server is busy, waking one can take a little longer, and occasionally you'll see a message that all computers are in use and to try again in a moment.

A computer counts the time it's awake, for the bot that leads the chat, including while it's paused because nobody is using it; it goes to sleep after a few minutes unused. Its time is counted every ten minutes while it's awake, and the rest when it sleeps, each part on the day (UTC) it fell. A command counts the time it runs. Both show in **Settings** → **Spending**, as **Computer time** and **Commands**, at no cost.

### Update and Reset

Open **Settings** → **Computer**:

- **Update** always shows **Up to date**. Your chats' computers' browsers are kept up to date for you, and updating keeps their saved sign-ins.
- **Reset** starts afresh the computers of the chats of this home where you're the only person. Open pages close, and saved sign-ins and website data are cleared. Mercbot asks first. A chat with other people keeps its computer, because it's theirs too. Your chats, routines and skills stay, and so does the vault.

Reset is useful when a website is stuck in a strange state, or when you want your chats' computers to forget every website they're signed in to.

A single chat's computer has its own **Reset**, under **Computer** in **Chat details**, with a line beside it saying what it does: it signs the computer out of everything and closes its pages, and the chat and its files stay. The person who started the chat and the home's owners and admins can reset it, and in your chat with one bot, you can.

## Connect accounts

**Connect accounts** is where you choose which outside apps your home's bots can use. Apps and accounts you add belong to the home you're in: everyone in it, and their bots, can use them. Apps the Builder makes can use them too, once a home's owner or admin allows it for that app (see [Logic: formulas, scripts and app jobs](/help/apps-logic)). Open it from the sidebar, or type "Connect accounts" in the search palette (**Ctrl+K**). On a phone it fills the screen. **Skills** in the search palette, or **Ctrl+Alt+W**, opens it straight on your private skills.

The catalogue shows:

- **Recommended for you** at the top, then a section for each category.
- Category chips: **All**, **Password Managers**, **Productivity**, **Communication**, **Design** and **Code**, with **More** for Data, Sales, Marketing, Finance, Research and Support. **View all** opens a whole category.
- A search box, **Search accounts and skills**, which finds apps by name or description. It lists the first eight; when more match, it says how many, so type more of the name to narrow them.
- A summary at the top right, such as "3 connected", which opens **Your accounts and skills**: the apps added to the home with their state, and your private skills.

Each app that's connected to Mercbot has a small badge: **Beta** means built but not yet tested by hand, **Tested** means tested, and **Works well** means it has worked well in everyday use. The list shows **Tested** and **Works well**; **Beta**, which most of them have, shows on the app's own page. An app that's coming soon has no badge yet. Hover over the badge to see what it means.

Select an app to open its page. It shows a description, the home's accounts, the app's tools, **What your bots learn** from it, and an Information table (capabilities, developer, category, website and availability). **Share** copies a link to the app, and **View source** shows the app's definition.

## Add an app and sign in

Only one button signs you in: **Sign in with Google** (or Microsoft, GitHub, or the app's name), and it says what happens next. Every other button just takes you there.

1. In Connect accounts, select **Add** next to the app, or open its page and select **Add to this home**. The app is added and the **Add account** step opens.
2. Type a **Label** if you like, such as "Work". It's optional: without one, the account shows its address.
3. Read who will use it: for example **Everyone in Smith family, and their bots, can read and send from the account you connect.** Connect an account only if you're happy to share it in this home (see below).
4. Select **Sign in with Google** (or the app's own). On a computer, a small window opens with the app's own sign-in page; on a phone, the sign-in takes the page and brings you back. Pick the account, sign in and agree to what Mercbot asks for.
5. The window says **Connected to Google** (or Microsoft, GitHub, Calendly, Notion or Todoist) and closes by itself. Back in Connect accounts, the account shows **Connected** and a note confirms it.

A sign-in you didn't start with that button, such as a sign-in link someone sent you or **Try again** after one that failed, starts nothing by itself: the page names the app's account and the home and asks you to select **Continue**, only if you started it yourself. **Cancel** goes back to Mercbot.

If the window stays open, for example because you closed Mercbot meanwhile, select **Close**. If your browser won't let the page close its own window, it says **You can close this tab now**. The small **Back to Mercbot** link under it opens Mercbot.

To add another account of the same app later, open the app's page and select **+ Add account**.

The app's maker handles your login on its own page, so Mercbot gets a key to act for you, never your password. Connect accounts keeps checking for a few minutes while you sign in, so there's nothing to refresh.

Finish the sign-in in the browser you started it in, within 15 minutes. A sign-in belongs to that browser: if the app's page sends another browser back to Mercbot, such as one you copied the sign-in page's address into or someone you sent it to, the page says **This sign-in was started in another browser, so nothing was connected**, and nothing is. Start again from Connect accounts in the browser you sign in with.

A bot can also suggest an app. If you ask for something that needs an app you haven't connected, the bot posts a card for it in the chat. Its **Connect** button explains what connecting means (changes you can undo go ahead, anything that reaches other people or can't be undone waits for a yes on its card unless you asked for exactly that, and the account can be removed at any time) and shows the same **Add account** step, whose **Sign in with Google** (or the app's own) signs you in. As soon as you've signed in, the card shows **Connected** and the bot finishes the job it was waiting to do, by itself: there's no need to ask again. If the bot is busy with another of your messages, it finishes that first. On a phone, where the sign-in takes the whole page, it brings you back to the card's chat. It waits up to 30 minutes for you to finish signing in; if you cancel the sign-in, the card stays as it was, so you can select its button again.

If you run your own copy of Mercbot that's only reachable from your own machine, the sign-in may not be able to come back to Mercbot by itself. The app's page then shows a box: paste the whole address the sign-in page ended on and select **Finish**.

### Apps connected with API credentials: Sedna

Some apps have no sign-in for other apps. Sedna, the shared email for shipping teams, connects with API credentials that an admin of your Sedna organisation makes, and they're the whole home's: only the home's owners and admins connect it.

1. In Sedna, an admin opens **Settings**, then **API Credential Management**, and makes a credential. Note its client ID and secret. Give it these permissions to read: COMPANY_READ, USER_READ, TEAM_READ, MESSAGE_READ, EVENT_READ, CATEGORYTAG_READ, JOBREFERENCE_READ, COMMENT_READ, DOCUMENT_READ, TEMPLATE_READ and CONTACT_READ; and to change things: MESSAGE_WRITE, MESSAGE_DELETE, JOBREFERENCE_WRITE and CONTACT_WRITE. For reading only, the first ones are enough. If that page isn't there, your Sedna plan may not include the API: ask Sedna's support.

   If another program of yours already uses Sedna's API with a **username and password** (Sedna calls that Basic auth), that pair is one of these credentials: paste its username as the **Client ID** and its password as the **Client secret**. Mercbot first asks Sedna for a key with them; if Sedna gives none, it uses them as a username and password, as your other program does.
2. In Connect accounts, open **Sedna** and select **Add to this home**. A form opens on the page instead of a sign-in window.
3. Type your **Sedna address** (the first part of the address you open Sedna at, the *acme* of acme.sednanetwork.com), the **Client ID** and the **Client secret**, and select **Save credentials**. Once you've typed the address, the form also links to your Sedna's API Credential Management page.

Mercbot checks the credentials with Sedna before keeping them: a wrong ID or secret is refused in the form, and nothing is saved. Once they're accepted, the account shows your company's name and **Connected**, and a note says how many of the home's people Sedna knows by their email address. **Change credentials** enters new ones; the bin on its line (after **Remove it for everyone in** your home?) deletes them from Mercbot, with who each person is in Sedna.

**Who you are in Sedna.** The credentials read the whole organisation, so a bot reads only what *your* Sedna teams see. Mercbot finds you by your email address. If no Sedna user has it, Sedna's page shows **Who you are in Sedna**: type your name, find yourself and select **This is me**. An owner or admin confirms it under **People** (an owner's or admin's own choice counts at once). Until then your bots read nothing in Sedna. Nobody can choose a Sedna user that someone else in the home already is.

### Email from any provider

**Email (any provider)** connects a mailbox that isn't a Gmail or Outlook sign-in: iCloud, Fastmail, Yahoo, Zoho, your own domain's, or Gmail itself with an app password. Your bots read, search, sort, draft and send with it as they do with Gmail, and apps use it for new mail. It sends through your own provider's mail server, as your mail app does, so what it sends comes from you and lands where your own mail does.

1. In Connect accounts, open **Email (any provider)**, select **Add to this home**, then **+ Add account** and **Add**.
2. Select **Enter your email details** and type your email address and an **app password**: a password your provider makes for one program, which you can take back at any time. **How to set it up** shows your provider's steps (it opens on your provider once you've typed your address). For Gmail: turn on 2-Step Verification, then make an app password at myaccount.google.com/apppasswords.
3. For Gmail, iCloud, Fastmail, Yahoo and Zoho, the servers are filled in for you. For any other provider, type the incoming (IMAP) and outgoing (SMTP) servers its help lists, under **More options**. There too: **Your name**, shown beside your address on the mail you send, and a **Username** for a server whose sign-in isn't your email address.
4. Select **Test**. Mercbot signs in to read and to send, sends a test message to your own address and looks for it in your inbox, and says how each step went. Then select **Save credentials**.

Mercbot connects only over encrypted connections. Outlook.com, Hotmail and Microsoft 365 don't accept passwords from mail programs any more: connect **Outlook** instead. Proton Mail needs its Bridge on your own computer, so it can't be connected. On an Email account, labels are folders, and a folder is deleted only once it's empty, since deleting a folder deletes the mail in it.

### Calendars on iCloud, Fastmail or Nextcloud: CalDAV

**CalDAV calendar** connects calendars on any server that speaks CalDAV, the open standard most calendars use: iCloud, Fastmail, Nextcloud and many more. In Connect accounts, open **CalDAV calendar**, add an account and select **Enter your calendar details**: the calendar server (caldav.icloud.com, caldav.fastmail.com, or your Nextcloud's address followed by /remote.php/dav), your username and an app password. **How to set it up** has each provider's steps. Mercbot checks them with the server before saving. Your bots then read your calendars, find free time and add, change or remove events, asking you first as with Google. Invitations are sent and answered from your calendar app.

### Your Vibe64 work: Vibe64

**Vibe64** lets you follow and steer your Vibe64 sessions from Mercbot, in a chat or by voice: ask what your sessions are doing, read a chat, answer a session's question, send it a message or stop it. In Connect accounts, open **Vibe64**, select **Add to this home**, give your Vibe64 workspace's address in the **Add account** step, and sign in to your workspace in the window that opens, as you sign in to its editor, then approve Mercbot there. If Mercbot can't reach your workspace, it says which address it tried: if that isn't your workspace's, remove the account and add it again with the right one. Ask your bot to keep an eye on something, such as "tell me when the vault session asks me something" or "tell me when the shop's release is out", and it usually does so by itself after sending a session a message. When it happens, Vibe64 tells Mercbot at once, and the home's main bot says so in your private chat with it, with a button that opens the project in Vibe64. Ask your bot what it's watching, or to stop watching something, at any time.

A secret Vibe64 needs, such as a client secret, never goes through Mercbot or its AI: the chat shows a button such as **Open Vibe64** with "Vibe64 needs your Google client secret", and you type the value on Vibe64's own page. Confirmations, such as saving a session, work the same way. Never paste a secret into a chat; your bot will send you to Vibe64's page instead. Removing the account in Connect accounts withdraws Mercbot's access in your workspace too.

### CompAS

Your bots work in **CompAS** as you, doing whatever you can do there, and never as anyone else. CompAS has two kinds of key, and Mercbot takes both:

- **Your own key** acts only as you. Anyone in the home can add one for themselves, and only your turns use it: nobody else's bots ever use your key.
- **The home's key** is made by an admin of CompAS and acts as each person in the home. Only the home's owners and admins can add it. On your turn it acts as the CompAS user with the email address you sign in to Mercbot with.

If you have your own key, it's always the one used, even when the home has a key too.

To add a key, open **CompAS** in Connect accounts, select **Add to this home**, give the CompAS address in the **Add account** step, then select **Enter your CompAS key**. Choose **My own key** or, if you're an owner or admin, **The home's key**, and paste the key. Mercbot tries the key with CompAS before keeping it, and nothing is saved if:

- the key is wrong;
- your own key is really someone else's;
- the key isn't the kind you chose.

If the home's key can't act for you, because CompAS has no user with your sign-in address, your bot tells you so and asks you to connect your own key. It never uses someone else's account instead. The same happens if nobody has added a key you can use.

Your bots read at once and ask before changing anything. If CompAS later turns a key down, its account shows **Not connected**: enter a new key. Only you can enter or change your own key. Any owner or admin can change the home's key, and an owner or admin can remove any CompAS account.

### Calendar feeds

**Calendar feed** reads a calendar someone publishes, from its iCal (ICS) link: a school's term dates, a club's fixtures, a team's rota, or a read-only copy of your own. In Connect accounts, open **Calendar feed**, add an account and paste the link (it starts with https:// or webcal://). Mercbot reads it every 15 minutes and never changes it: your bots can read its events and find free time around them, and an app's Calendars links it into the home's events, where its events can't be changed. A calendar bigger than 8 MB can't be connected: link one of its calendars rather than all of them. A private link is like a password: anyone who has it can read that calendar.

### Contacts on iCloud, Fastmail or Nextcloud: CardDAV

**CardDAV contacts** connects address books on any server that speaks CardDAV, the open standard for contacts: iCloud (contacts.icloud.com), Fastmail (carddav.fastmail.com), Nextcloud (its address followed by /remote.php/dav) and many more. It's set up as **CalDAV calendar** is, with your username and an app password, and **How to set it up** has each provider's steps. Your bots then find, add, change and remove contacts, as with [Google Contacts and Outlook](#contacts-google-contacts-and-outlook), and apps' **Address books** link them into the home's contacts, each showing **CardDAV** as where it comes from.

### Everyone in the home uses its accounts

Every account connected in a home is the home's. Everyone in the home, and every bot there, can use it, in any chat, Public or Private. Each account's line says so in plain words, such as **Everyone in Smith family, and their bots, can read and send from `pat@example.com`.** for a mailbox, then who added it (**Added by Pat.**, or **Added by you.**).

- **Sending stays clear.** A draft card shows which mailbox the email goes from, in words, such as "your Gmail, which the home shares" or "the home's Gmail Sam connected", and it's answered like any other card: only by the person whose message started the work (see [Approval cards](/help/approvals-and-privacy#approval-cards)).
- **Sign-in codes stay with whoever connected the mailbox.** When a bot reads a mailbox someone else connected, Mercbot hides the sign-in codes and sign-in links in it, so a bot sees them only when the person who connected it is the one asking. This is worked out from the wording of each email, so now and then it hides a code that isn't a sign-in code, such as a discount code.
- **Who can change an account.** The person who added it and the home's owners and admins can rename it, sign it in again, choose its pace and remove it. Everyone else sees its status.
- **Your accounts go with you.** If you're no longer in a home, for example because an owner or admin removed you, the accounts you connected there are signed out and removed, and the **Activity** tab in **BotApp Center** says so. Your accounts in your other homes stay.

To keep an account to yourself, connect it in a home only you are in, such as the first one you made.

Sedna works in any chat, always as the asking person's own Sedna user: its API credentials could read the whole organisation, so a bot reads only your own Sedna teams.

CompAS is the exception to sharing: a person's own CompAS key is used only for them, and its line says **Only you, and your bots, use** it. The home's CompAS key is used for everyone without their own, each as themselves.

### More than one account

You can connect several accounts of the same app, such as a work and a personal Gmail. Select **+ Add account**, type a label if you like (for example "work"), and select **Sign in with Google** (or the app's own). Account lines read "label · address", or just the address. Select an account's label to change it.

With several accounts, a bot reads all of them unless you name one, and groups its answer by account. It names each account in words, by whose it is and its app ("your Google calendar, which the home shares", "Ana's Outlook calendar", "the home's Gmail Sam connected"), and shows an address only when you ask for it or when two accounts would otherwise read the same. Every connected account is the home's, so a bot calling one yours also says the home shares it. You can name an account by its label, its address, or its app ("the Google one"). "My calendar" means the account with your own address. When a bot has to choose one account for a change, it asks once and keeps to your answer in that chat.

### Request pace: how fast Mercbot uses an app

Every app limits how many requests it takes from one account, and Mercbot keeps each connected account to a share of that limit, from all your bots and routines together. An app's page shows **Request pace** with three choices for each connected account:

- **Gentle** uses a tenth of what the app allows. Choose it when other programs use the same account, such as your Sedna organisation's other integrations.
- **Normal** (the default, for every account until someone changes it) uses four tenths.
- **Fast** uses nine tenths: close to the app's limit, never over it.

The person who added an account and the home's owners and admins choose its pace. Sedna, for example, allows 100 requests a second: Normal sends at most 40, Gentle at most 10. Sorting or reading many emails at once uses a turn for each, so the next request may wait a little longer.

If an app asks Mercbot to wait, Mercbot sends that account nothing until the wait is over, and a bot or card says, for example, **Sedna is busy: try again in 30 seconds. Nothing was done.** It says the same when the account's pace has no turn free in the next 20 seconds because your bots already used it. Try again after the time it names. A routine that meets a busy app reads the same new mail on its next run, so nothing is skipped.

## Account states

Each account on an app's page shows where it stands:

| State | What it means | What to do |
| --- | --- | --- |
| **Connected** | Bots can use the account. | Nothing. The bin removes it. |
| **Needs sign-in**, with **Sign in again** | The account's sign-in has lapsed, or the app stopped accepting it. | Select **Sign in again** and pick the same account. |
| **Needs sign-in**, with **Sign in** | The account was added but hasn't been signed in yet. | Select **Sign in**. |
| **Needs sign-in**, with **Reconnect** | A sign-in was started but not finished. | Select **Reconnect** and finish signing in. |
| **Needs sign-in**, with **Try again** | The sign-in was cancelled or refused. | Select **Try again**. |
| **Needs more access**, with **Sign in again** | The account was connected before the app asked for more access. It still works with what it has. | Select **Sign in again** when convenient. |

**Your accounts and skills** shows each app with its worst state, such as **Needs sign-in** or **No account yet**, so an app that needs you stands out. Select it to open its page, where the account's button is. Six apps show at first; **Show all** lists the rest.

Signing an account in again keeps it the same account. The app's sign-in page suggests the account's own address and lets you pick. If you sign in as a different address, nothing changes, and the page says so: to connect that one, use **+ Add account**.

If a sign-in is cancelled or doesn't work, the page says **Couldn't connect** and why. **Try again** starts the same sign-in again. Never sign in from a link someone else sent you to connect an app: it would connect your account to theirs, and Mercbot refuses it.

### Work accounts that need approval

Some organisations only let their staff connect apps that an administrator has approved. If that happens with a Microsoft or Google work or school account, the sign-in page says **Your organisation needs to approve Mercbot**. You did nothing wrong.

1. Select **Copy the link** under **Approval link for your IT department**.
2. Send the link to your IT department.
3. Once they've approved Mercbot, select **Try again** or **Sign in** on the account's line and sign in again.

### Remove an account or an app

- **The bin** on an account's line removes that account, connected or not, the first and the only one too. Mercbot asks first (**Remove it for everyone in** *home*? **Their bots stop using it.**), then deletes its key. Google, Calendly, Notion and Todoist are also asked to withdraw Mercbot's access on their side (Google unless another connected account still uses the same Google account), Google again over the next week if it refuses or doesn't answer. Calendars and address books linked through the account are unlinked, and the events and contacts copied from them are deleted. The person who added the account and the home's owners and admins see the bin. Removing an app's last account keeps the app in the home.
- **Remove from this home** on the app's page removes the app and all the home's accounts of it, after asking (**Remove Gmail from** *home*, **with its account? Everyone's bots stop using it.**). Owners and admins can always do it; the person who added the app can while every account of it is one they added. You can add it again any time.

To stop bots doing just one thing with an app, switch that action off under **Tools** instead.

## Tools: a switch for each action

Once an app has a connected account, its page shows **Tools**, with a count such as "25 of 25 enabled". Open it to see every action bots can take with that app, each with its own switch. Gmail has 25 actions, Google Drive 19, OneDrive 16, Outlook 43 (mail, calendar and contacts) and GitHub 52. Calendly, Notion and Todoist list the actions the app itself offers, as it last described them, once someone has connected it.

Switch off anything you never want bots to do. For example, switch off **Send email** and **Forward email** in Gmail and keep **Write emails for you to send**, so your bots can prepare emails but never send them. A switched-off action is gone from your bots completely: they won't do it through the app, and they're told not to do it on the app's website either. If you ask for it, the bot tells you it's switched off in Connect accounts.

Tool switches are the home's: they apply to every bot in the home, in every chat. Only the home's owners and admins can switch an action off or on; everyone else sees the switches.

## What connected accounts let bots do

Bots read freely. Changes that are easy to undo, such as sorting mail or saving a draft, go ahead. Anything that sends, shares, deletes or invites people goes ahead only when you asked for exactly that; otherwise the bot asks first, with **Go ahead** and **Don't do it**. Your own rules in **Settings** can change when bots ask. Each change leaves a line in the chat saying what was done.

### Mail: Gmail and Outlook

- Search mail and read messages or whole conversations.
- Write emails as a draft card in the chat. You can edit the text, then select **Send** or **Discard**. When the draft is from a connected mailbox, it's sent from that mailbox.
- Keep drafts saved in your mailbox: list, read, create, update, delete and send them.
- Forward mail.
- Sort mail: archive, move to the bin (or delete and restore in Outlook), mark as spam or junk, mark as read, star or flag, and add labels or categories. Each can be undone.
- Create, rename and delete labels (Gmail) or folders (Outlook), and see your send-as addresses and Gmail filters.

### Calendars: Google Calendar and Outlook

- List your calendars and whose they are, read events, and search events by words.
- See all the dates of a repeating event.
- Check when you're busy or free across every calendar.
- Create, update and delete events, and reply to invitations. Adding an event to your own calendar goes ahead; inviting people asks first unless you asked for it.

Bots use your calendar's own time zone, so Google and Outlook show the same times: your own Google calendar's, or, if you haven't connected one, the first Google calendar connected in the home.

### Contacts: Google Contacts and Outlook

Bots look people up by name for an email address or phone number. They also add a contact to an address book, change a contact's details (name, first email and phone, organisation and role, address, birthday; the rest stays as it is) or remove one. Adding a contact goes ahead; changing or removing one asks first unless you asked for exactly that (see [What always asks first](/help/approvals-and-privacy#what-always-asks-first)). Each of the three is its own switch under the app's **Tools**. A change to a contact in your home's contacts, in the **Contacts** app say, reaches a linked address book too (see [Contacts in your apps](/help/apps-contacts)).

### Files: Google Drive and OneDrive

- List recent files, search, browse folders, and see a file's details and who it's shared with.
- Read a file's contents, or download or export a copy into the chat's folder, under **Drive**, where it appears as a file card.
- Create folders, files and documents, update them, move, rename and copy them.
- Share files, and (Google Drive) read, add and reply to comments. Sharing and comments ask first unless you asked for them.
- Move files to the bin. Bots never delete a file for good.
- Save a file a bot made into your drive.

Google Drive asks for access to your whole Drive, so bots can work with any of your files. A Drive connected before it asked for that shows **Needs more access**: until you sign in again, bots can only change files Mercbot made there.

### GitHub

- Search and read issues, pull requests, discussions, code, commits, repositories, users and organisations.
- Read repositories: branches, commits and comparisons, files and folders, tags, releases, collaborators, and automation runs with their logs.
- Read pull requests' changes and reviews.
- Make changes: comment, create and update issues and labels, add sub-issues, create, update, review and merge pull requests, create branches and releases, and re-run automation.

GitHub changes go ahead only when you asked for exactly that change; otherwise the bot asks first. Comments on issues and pull requests always ask.

### Pushing code from a bot's command line

Where your Mercbot has its GitHub App, a bot can also work on your repositories from its command line: clone a private one, push a branch and open a pull request with `gh pr create`.

1. **Connect GitHub** in **Connect accounts**. You sign in through Mercbot's GitHub App. If it isn't on your GitHub yet, the window that says **Connected to GitHub** has an **Install on GitHub** button. On GitHub, choose the account and the repositories Mercbot's GitHub App may reach: all of them, or only some.
2. **Ask the bot**, for example "fix the typo on the About page of my website repo". The first time it needs a repository, the bot posts a card: **Let Ada use ann/site?** The card says whether its commands could push there or only read it.
3. **Choose on the card.** **Just this task** lets that bot use the repository in this chat for the next 4 hours. **Always for this bot** lets it use the repository in every chat until you remove it. **No** lets it use nothing. If the bot picked the wrong one, **Choose another repository** searches yours as you type. Only the person who asked can answer the card.
4. **The bot carries on.** Each command that works on the repository gets its own key from GitHub, for that one repository only. The key lasts at most an hour and is withdrawn when the command ends. The bot works on a branch of its own and opens a pull request. It pushes to the default branch only when you ask it to.

To change which repositories Mercbot's GitHub App can reach, open your GitHub account in **Connect accounts** and choose **Choose repositories**, or go to your GitHub settings under **Applications**. To take back a bot's permission, open the bot's card: **Details** lists **GitHub repositories**, each with a remove button. The bot asks you again next time.

A few things to know:

- **Protect your default branch.** On GitHub, add a branch rule to `main` (**Settings** → **Rules** → **Rulesets**) so changes reach it only through a reviewed pull request, whoever pushes.
- **Your own GitHub only.** In a room, a bot works with the GitHub of the person who asked it and that person's yeses. It never uses someone else's, even when everyone in the room can see the conversation.
- **It can never do more than you can.** On a repository you can only read, its commands can only read too. They can't change GitHub Actions workflows, or your account's or organisation's settings.
- **The key never shows.** Wherever a command's output appears, in the chat or in its log, the key is replaced with `***`. A command signed in to GitHub always runs on its own, never in the Terminal.
- **Connected before the GitHub App?** A GitHub account connected earlier keeps working for reading and for issues and pull requests. It shows **Sign in again**. Sign in again to let bots push.

### Sedna

Bots work in your own Sedna teams' shared email, as you: the Sedna user with your email address, or the one you picked and an owner or admin confirmed.

- **Read:** the newest messages that came into your teams ("anything new from the brokers today?"), messages with a tag or linked to a job reference such as a voyage or deal number, and one message: who sent it to whom, its text, tags and job references, who it's assigned to, your team's comments and its attachments. Lists of tags, job references, your teams, contacts and templates.
- **Write a message or a reply:** the bot shows it on a draft card, from you and one of your teams, with To, Cc, subject and text you can edit. **Send** sends it from Sedna. It can start from one of your teams' templates, and attach files from the chat's folder. Ask the bot to write in your own style if you've set one up.
- **Replies:** Sedna's API can't answer a message inside its conversation, so a reply goes out as a new message to the sender, with "Re:" and their message quoted below. Sedna may show it outside that conversation's thread. The card says so.
- **Drafts in Sedna:** the bot can also save a draft in your Sedna Drafts, change one of your own drafts, add files to it and send it.
- **Sort:** add or remove tags, and link or unlink job references. A new job reference is made only when you ask for one.
- **Assign** a message to a colleague in its team. Sedna tells them, so the bot asks first unless you asked for exactly that. Sedna's API can't take an assignment off: do that in Sedna.
- **Attachments:** save one or all of a message's attachments into the chat's folder, under **Sedna**.
- **Contacts:** add a contact or change one, only when you ask.

Everything happens as your own Sedna user, only on your own teams' messages, in whatever chat you ask in; everyone who can open that chat sees what the bot reads and drafts there. Sending and assigning reach other people, so they ask first unless you asked for exactly that; see [What always asks first](/help/approvals-and-privacy#what-always-asks-first). A copy of Mercbot that isn't live (Development, Test or Staging) changes nothing in Sedna: it logs what it would have done. Sedna has no search across message text: bots find messages by tag, by job reference, or as what came into your teams since you last asked (the first time you ask, from then on; older mail by tag or job reference). Mercbot keeps to Sedna's [Request pace](#request-pace-how-fast-mercbot-uses-an-app), and if Sedna asks it to wait, the bot says when to try again.

If Sedna doesn't answer a send or a change, the bot never tries again by itself: it may have gone through. The card or the bot says so: look in Sedna first, then try again if it isn't there. Message comments are read only, because Sedna's API can't add them.

### Calendly, Notion and Todoist

These apps bring their own actions: when a bot needs one, it reads what the app can do and the app's own advice, then uses it as your account.

- **Calendly:** see who booked and when you're free, share booking links and make one-off ones, and cancel meetings.
- **Notion:** search, read and update pages and databases, and add comments.
- **Todoist:** add, reschedule and complete tasks, review what's due, and comment.

Reading goes ahead. A change goes ahead only when you asked for exactly that and the app says it can't do lasting harm; anything that deletes, or that the app doesn't vouch for, asks first. If you withdraw Mercbot's access on the app's own site, the account shows **Sign in** again and the bot tells you plainly that it isn't connected any more.

## Apps on their way

The catalogue lists hundreds of apps, and most of them aren't connected to Mercbot yet. An app that's coming has an **Ask for it** button that notes you want it, in your copy of Mercbot, where whoever runs it can see which apps are asked for most. It then reads **Asked for**, and the app's page says **Coming soon**. That includes apps such as Slack and Bitwarden, which have a page of their own but can't be signed in to yet.

When a bot needs an app that isn't ready, it still shows you the app's card in the chat, with an **Ask for it** button, and offers to do the job on the app's website in its browser meanwhile.

Bitwarden, under **Password Managers**, isn't connectable yet. Until it is, save the logins you want bots to use in the vault.

## Questions

### Can a bot work on my project on GitHub?

Yes. Where your Mercbot has its GitHub App, a bot can clone your private repositories, push a branch and open a pull request once you've allowed it on its card: see [Pushing code from a bot's command line](#pushing-code-from-a-bot-s-command-line). Without the app, it can work on a public repository: the bot copies it to the chat's folder, makes and tests the changes there, and gives you the changed files or a patch.

### Does my bot see my password when I connect an app?

No. You sign in on the app's own page, and Mercbot receives a key that lets your bots act for you. Your password never reaches Mercbot.

### Can other people in my home use my Gmail?

Yes, if you connect it in that home: everyone in the home, and their bots, can read and send from it. Each email a bot writes shows which mailbox it's from, and asks first by the same rules as your own mail ([Approvals and privacy](/help/approvals-and-privacy#what-always-asks-first)). A bot sees the sign-in codes and sign-in links in it only when you're the one asking. A private mailbox belongs in a home of your own, one only you are in: inviting someone to a home shares everything in it, its accounts included.

### Why is my app showing "Needs more access"?

The app now asks for more than it did when you connected it. It keeps working with what it has. Select **Sign in again** to give it the rest.

### Can I use an app that isn't in the catalogue, or isn't ready yet?

Yes, through its website. Ask the bot to do the job and it'll use its browser, signing in with a saved login, the secure form, or by handing you the screen.

### Will closing the live view stop my bot?

No. The live view only shows the screen. The bot carries on, and you can open the view again from the chat.

### Why did a chat's computer forget its sign-ins?

Someone reset it: **Reset** in **Settings** → **Computer** clears the saved sign-ins and website data of the computers in the chats where the person who selects it is the only person. Sleeping and updates keep them. Each chat's computer is separate, with sign-ins of its own.

## Related pages

- [The vault: saved logins and secrets](/help/vault)
- [Approvals, safety and privacy](/help/approvals-and-privacy)
- [Files, documents and pictures](/help/files)
- [Skills, routines and watches](/help/skills-and-routines)
- [Rooms, people and bots](/help/chats)
- [Settings and notifications](/help/settings)
- [Fixing common problems](/help/troubleshooting)
