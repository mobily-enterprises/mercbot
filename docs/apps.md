# Apps Mercbot connects to (D-33)

The decision and ordered list of 2026-10-27, stored as written below. Every app starts at **b**; only a
hand test promotes it to **✓**,
and a week of normal use without problems to **★**. Build in tier order.

## The five-minute test (the same for every app)

1. **Connect:** it shows as connected under the right account name. Add a second account where the app allows it.
2. **Read:** a plain request that needs the app gives a real answer and says which account it used.
3. **Change:** a small change. The bot asks before anything outward or hard to undo, does it, and confirms. Then undo it.
4. **Break:** remove access on the app's own site (or remove the account with its bin in Connect accounts), then ask again. The bot says plainly that the connection is missing and offers to reconnect. It never pretends.
5. **Verdict:** all steps pass = ✓. Any failure stays b, with a one-line note. Promote ✓ to ★ after a week of normal use with no problems.

## The list (as written)

TIER 1 — everyday life (families and everyone)
b Gmail · b Google Calendar · b Google Drive · b Google Docs · b Google Sheets · b Google Slides
b Outlook · b Outlook Calendar · b OneDrive · b Dropbox · b WhatsApp Business
b Zoom · b Microsoft Teams · b Slack · b Calendly
b Notion · b Todoist · b Trello · b Canva · b 1Password
b Shop · b Gopuff · b Sonos · b X
b Zapier · b IFTTT

TIER 2 — small business essentials
Money: b QuickBooks Online · b Xero · b Stripe · b Shopify Merchant · b Gusto · b Zoho Books
Contracts: b Docusign · b PandaDoc
Customers: b HubSpot · b Zoho CRM · b Intercom · b Zoho Desk · b RingCentral Phone · b RingCentral Chat
Marketing: b MailerLite · b Brevo · b Klaviyo · b Kit · b Buffer · b BulkPublish · b postiz · b TikTok for Business · b X Ads · b beehiiv
Forms & data: b Typeform · b Jotform · b Airtable · b Smartsheet
Projects: b Motion · b Monday.com · b ClickUp · b Basecamp · b Wrike · b Linear · b Atlassian · b Miro · b Lucid · b Coda · b Craft
Files & sites: b Box · b SharePoint · b Wix · b WordPress · b WordPress.com · b Webflow · b QRStuff
Meetings & notes: b Fireflies · b Otter.ai · b Fathom · b Granola · b Read AI · b Circleback · b Plaud · b Mem · b Heptabase · b Readwise · b Wispr Flow
Making things: b Gamma · b Descript · b Riverside · b ElevenLabs · b HeyGen · b invideo · b OpusClip · b PicsArt · b Framer · b Figma · b Krea · b fal · b Runway · b Mural · b Slides.com · b Excalidraw · b tldraw
Hiring & travel: b Upwork · b Workable · b Greenhouse · b Ashby · b Windmill HR · b Navan
Developers: b GitHub · b GitLab

TIER 3 — companies and specialists
Sales: b Salesforce · b Salesforce (Headless 360) · b Attio · b Apollo.io · b Gong · b Outreach · b ZoomInfo · b Clay · b Hunter · b Amplemarket · b Crustdata · b Fullenrich · b Clarify · b Vibe Prospecting · b Gojiberry AI · b Monaco · b Simmie · b Clearskies · b Landbase · b HighLevel · b ClickFunnels
Marketing & SEO: b ActiveCampaign · b Customer.io · b OneSignal · b Ahrefs · b Semrush · b Similarweb · b Adspirer · b Adspirer Retail Ads · b Adspirer Search Ads · b Omneky · b Profound · b athenahq
Finance ops: b Ramp · b Brex · b Mercury · b Chargebee · b RevenueCat · b RevenueCat Play Billing · b Whop · b Airwallex · b Airwallex Developer · b Link · b Mastercard Developers · b Switchbooks · b Daloopa
Company knowledge & BI: b Glean · b Guru · b Power BI · b Microsoft Dataverse · b ThoughtSpot · b Workday · b Juicebox · b UserTesting · b Listen Labs · b Perspective AI
Product analytics: b Amplitude · b Mixpanel · b PostHog · b Fullstory · b Pendo · b Pendo Mobile · b Statsig · b LaunchDarkly · b GrowthBook
Support: b Plain
Logistics & data providers: b Flexport · b Freight Right · b S&P Global · b D&B Commercial Graph · b D&B Risk Analytics · b Golf Intelligence by Stracka
Compliance & security: b Vanta · b Transcend · b Token Security · b Palo Alto Networks · b CrowdStrike Falcon Fusion · b CrowdStrike Falcon Foundry · b Cisco ThousandEyes
Automation: b Make · b Gumloop · b Celigo · b UiPath · b Composio · b Tines · b Lark · b Feishu · b Catalyst by Zoho

TIER 4 — investing and crypto (decide whether Mercbot wants these at all)
b Robinhood · b Webull · b eToro · b Coinbase · b Kraken · b Revolut X · b Capital.com · b Alpaca Trading API · b Alpaca Broker API · b Deriv · b X Money · b Phantom · b MetaMask Agent Wallet · b Aave · b 1inch · b Circle · b SideShift · b PayBox · b Natural · b Orthogonal · b Razorpay · b Razorpay ACE Marketplace · b Antom

TIER 5 — software development and infrastructure (low value for families/SMB)
Hosting & cloud: b Vercel · b Netlify · b Cloudflare · b Railway · b Render · b DigitalOcean · b Hostinger · b GoDaddy · b Azure · b AWS Core · b AWS Deployments · b AWS Amplify · b AWS Serverless · b AWS Databases · b AWS Data Analytics · b AWS SageMaker · b AWS Agents · b Amazon Location Service · b Google Cloud BigQuery · b Firebase · b Supabase · b Appwrite · b Convex · b Floot · b Monk.io · b Encore · b Macaly Cloud · b Replit · b Lovable
Databases & search: b MongoDB · b MongoDB Atlas · b Neon Postgres · b PlanetScale · b CockroachDB · b Turso · b Redis · b Upstash Redis · b ScyllaDB · b ParadeDB · b ClickHouse · b Elastic · b OpenSearch · b Pinecone · b turbopuffer · b Algolia · b Snowflake · b Observe by Snowflake · b Databricks · b Databricks Genie One · b dbt Labs · b Dagster · b Astronomer · b Hex · b Omni Analytics · b Omni Integrations · b AtScale · b Atlan · b Azure Cosmos DB · b prisma · b Basedash · b Artie
Monitoring & incidents: b Datadog · b Sentry · b Grafana Cloud · b Grafana Labs · b Coralogix · b Dynatrace · b Lightrun · b PagerDuty · b incident.io · b Firetiger · b Resolve AI · b Kong Konnect · b ngrok
Security & code quality: b Snyk · b Snyk API & Web · b Semgrep · b SonarQube · b Sonatype · b Checkmarx · b Chainguard · b Endor Labs Agent Kit · b Aikido · b Bright Security · b Dash Security · b Pi Security · b Zscaler · b Corridor · b JFrog · b Runlayer · b Opsera · b Port · b Vantage · b Antimetal · b Auth0 · b Clerk · b WorkOS
Dev tools: b Docker · b Postman · b Playwright · b Browserstack · b Browserless · b Browserbase · b Browser Use · b Buildkite · b CircleCI · b Bitrise · b Tuist · b Harness · b Temporal · b Twilio · b Sinch · b Infobip · b PubNub · b Resend · b Mailgun · b Knock · b Bird · b Linq · b Mux · b Cloudinary · b Scandit · b Roboflow · b Sourcegraph · b CodeRabbit · b Meticulous · b Jam · b GitBook · b ReadMe · b Mintlify · b Kapa · b IcePanel · b GSAP · b Svelte · b Sanity · b shadcn/ui · b React Doctor · b Dart and Flutter · b Modern Web Guidance · b Remotion · b HTML/CSS to Image · b Streamline Icons · b Mobbin · b Refero · b Magic Patterns · b MagicPath · b Superdesign · b Impeccable · b Wonder · b Paper · b Spacefast · b ChatPRD · b TierZero · b Coder · b Adobe Developer App Builder · b Atlassian Forge · b Atlassian Teamwork Graph CLI · b Glean Developer Docs · b Kody · b Chrome Devtools for Agents · b 21st.dev · b Adapter · b Runway Dev · b Forge · b Executor · b Liquid · b Mainframe · b Manufact · b Modem · b pstack · b Subtext · b Thermos · b Volcano · b Zernio · b Rewvyl · b Speko · b Pascal · b Stable · b Vexo · b Falconer · b Orchestrate · b Envoy · b Extend · b Allo · b Aleph · b Quo · b Raisely · b Cello · b Contracko · b Senselab · b Restream · b TubeAlfred · b VideoGen · b Higgsfield · b Cartesia · b Writer · b Ryze AI · b SCX AI · b QuiverAI
AI & data tooling: b Hugging Face · b Langfuse · b Braintrust · b Arize · b DataRobot · b Nvidia Skills · b AMD · b Meta Reality Labs · b Continual Learning · b Supermemory · b Mem0 · b Vertiso Memory · b Tavily · b Exa · b Parallel · b Firecrawl · b Apify · b Bright Data · b Context7 · b Context.dev · b You.com · b Treg · b TinyFish · b SuperMe · b Harmonic · b GitHits · b Monid · b Confidence by Spotify · b Adaption · b VAST DataEngine · b DataGrout · b Superagent · b AirOps · b here.now · b Blackbird Concierge · b EULER for Partners · b EULER for Partner Managers
Messaging for agents: b AgentMail · b Inkbox · b Migma · b Nitrosend · b Fastio · b Ando · b Streak · b Superhuman Mail

## Enrolment, tier 1 (researched 2026-10-27 from each maker's developer docs)

| App | How people connect | What registering an app takes | Gates before real users | Cost |
|---|---|---|---|---|
| Google (Gmail, Calendar, Drive, Docs, Sheets, Slides) | OAuth, done | done | Verification before public use; Gmail (restricted) needs a yearly third-party security assessment. `drive.file` avoids it for Drive. Testing mode: 100 users, sign-ins expire after 7 days | Assessment about $500–4,500 a year |
| Microsoft (Outlook, Outlook Calendar, OneDrive, Teams) | OAuth, done | Microsoft AI Cloud Partner Program, for publisher verification | Without verification many work accounts can't consent; admins may block. Teams chat isn't available for personal accounts | Free |
| Dropbox | OAuth | Dropbox App Console app | Production approval needed within 2 weeks of the 50th user (500 max before) | Free |
| WhatsApp Business | Meta Embedded Signup (Tech Provider) | Meta business portfolio + business verification + App Review | **Meta's platform terms bar general-purpose AI assistants**; only WhatsApp Business numbers | Per-message fees, paid by each business |
| Zoom | OAuth | Zoom Marketplace app | Works only in the Zoom account that registered the app until Zoom's review and security audit | Free |
| Slack | OAuth | Slack app with public distribution | Without Slack Marketplace approval, reading channel history is limited to 1 request a minute; https return addresses only | Free |
| Calendly | Its own connection point (MCP), **built** (see below) | nothing: Mercbot registers itself | None documented | Free; some actions depend on the user's plan |
| Notion | Its own connection point (MCP), **built** (see below) | nothing: Mercbot registers itself | None for the connection point (a public REST connection would need Notion's review); workspace guests can't connect | Free |
| Todoist | Its own connection point (MCP), **built** (see below) | nothing: Mercbot registers itself | None | Free |
| Trello | OAuth 2.0 | Trello Power-Up admin (in a Workspace) | None; 300 requests per 10 s shared by all users | Free |
| Canva | OAuth | Canva Developer Portal integration | Canva review before public use | Free |
| 1Password | Each person pastes a service-account token | nothing | Can't reach Personal/Private vaults | Included in their plan |
| Shop, Gopuff | No public API for a consumer's account | nothing | Bots use the website in their browser instead | — |
| Sonos | OAuth | Sonos company developer account (publisher agreement) | None for release | Free |
| X | OAuth | X developer console, with credits bought in advance | Some actions (follow, like) removed from self-serve | Pay per use, e.g. $0.005 a read, $0.015 a post |
| Zapier, IFTTT | Each person pastes a webhook link (full OAuth means Mercbot publishing itself on their platform) | nothing for webhooks | — | Users need a paid Zapier or IFTTT plan |

## The general connector: apps that host their own connection point (D-34, built 2026-11-11)

An app whose maker hosts a connection point for AI assistants (a remote MCP server) is added with a
`plugins/<id>/` folder: `plugin.json` with an `mcp` block (its address, the action that says who signed in,
and the actions that tell other people) and a `skill.md` with the app's notes for bots
(`plugins/README.md`). Everything else comes from the app: where its sign-in is, a registration Mercbot makes
there once per copy (kept in `connector_apps`, reused by every server), and its actions, which bots read and
use through `connected_app_actions` and `use_connected_app` and people switch off under **Tools**. Every copy
signs in directly, never through a hub. The first three, in tier-1 order, are the first ones that
let Mercbot register itself; each was checked against its own published sign-in description on 2026-11-11:

| App | Connection point | Sign-in | Simulated in a test copy (D-69) |
|---|---|---|---|
| Calendly | `https://mcp.calendly.com/` | Calendly's own (calendly.com), PKCE; scheduling (read, write), the scopes Calendly gives clients that register themselves (its description also lists notetaker, which its MCP documentation doesn't issue); needs an https address | cancelling a meeting, booking for an invitee, inviting people to the organisation |
| Notion | `https://mcp.notion.com/mcp` | Notion's own (mcp.notion.com), PKCE; the person picks the workspace | comments |
| Todoist | `https://ai.todoist.net/mcp` | Todoist's own (todoist.com), PKCE; read and write | comments, assigning tasks |
| Vibe64 (D-265) | each account's own: the person's Vibe64 workspace's address, `/mcp` added | the workspace's own, PKCE, Mercbot registering with each workspace once | nothing: it reaches no other people |
| CompAS (D-288, D-290) | each account's own: its CompAS workspace's MCP address, given in full (`https://<host>/api/w/<workspace>/mcp`) | none: a key, as docs/mcp-keys.md says: the person's own user key (naming nobody, used only as them), or the home's super key (naming the person whose turn it is in `Act-As-User`) | nothing: untested against a real CompAS |

Next, in the same order: **Trello** (`https://mcp.trello.com/v1`, Atlassian's sign-in, which lets Mercbot
register itself; checked 2026-11-11). Dropbox, Zoom, Slack and Canva need an app registered by hand
(`mcp.env` in `plugin.json`). In tier 2, Linear (`https://mcp.linear.app/mcp`) and Atlassian.

### The five-minute test, per app

Each runs on any copy (Mercbot registers itself with the app the first time) and needs a real account of
the app; Calendly needs a copy at an `https://` address (it refused `http://127.0.0.1` when tried on
2026-11-12, as its documentation says). On a test copy, the actions in the table's last column are only
written to the log.

**Calendly**
1. Connect: Connect accounts → Calendly → **Add to this home**, then **Sign in with Calendly**, sign in on calendly.com
   and allow Mercbot; the window closes itself. The account shows Connected, named by your Calendly email. A second
   account: **+ Add account**, signed in as the other one in that window.
2. Read: "Who has booked time with me through Calendly this week?" Real meetings, naming the account.
3. Change: "Make me a one-time link for a 30-minute intro call." A link comes back; it reaches no one until
   shared. Undo: remove that link on calendly.com.
4. Break: remove Mercbot's access where calendly.com lists connected apps, then ask the step 2 question
   again. The bot says Calendly isn't connected any more and offers to reconnect; Connect accounts shows
   **Sign in again**. Then remove the account with its bin in Connect accounts, and ask once more.
5. Verdict, as above.

**Notion**
1. Connect: Connect accounts → Notion → **Add to this home**, then **Sign in with Notion**, sign in, pick the workspace
   and allow. The account shows Connected, named by your Notion email. A second workspace is a second account
   (**+ Add account**).
2. Read: "What tasks are marked 'In progress' in our team tracker?"
3. Change: "Add a page called 'Ideas for the spring newsletter' to my private section." Undo: delete the
   page in Notion.
4. Break: in Notion, Settings → Connections, disconnect Mercbot, then ask the step 2 question again: the bot
   says Notion isn't connected any more and offers to reconnect. Then remove the account with its bin in Connect accounts.
5. Verdict.

**Todoist**
1. Connect: Connect accounts → Todoist → **Add to this home**, then **Sign in with Todoist**, sign in and allow. The
   account shows Connected, named by your Todoist email.
2. Read: "What's on my to-do list for today?"
3. Change: "Add 'buy birthday card for Leo' for Saturday morning." The bot reads it back. Undo: ask the bot
   to delete it (it asks first), or delete it in Todoist.
4. Break: in Todoist, Settings → Integrations, remove Mercbot, then ask the step 2 question again: the bot
   says Todoist isn't connected any more and offers to reconnect. Then remove the account with its bin in Connect accounts.
5. Verdict.

## Apps connected with a home's API credentials: Sedna (D-93, D-94, built 2026-11-19)

Sedna (sedna.com, a shared email for shipping teams) has no sign-in for other apps: an admin of the Sedna
organisation makes API credentials on its API Credential Management page (in Sedna, Settings → API Credential
Management, at `https://<tenant>.sednanetwork.com/platform/settings/api-credential-management`), and an owner or
admin of the home enters them in Connect accounts. If that page isn't there, the organisation's Sedna plan may not include
the API: ask Sedna's support. Bots read (D-93), and write and run routines on new mail (D-94), always as the
person's own Sedna user. Checked against developers.sedna.com on 2026-11-19; nothing was asked of Sedna. Credentials
another program uses with Sedna's API as a username and password (Basic auth) are the same credential: the username is
the client ID, the password the client secret. Mercbot asks Sedna for a key with them first, and uses them as Basic
auth when Sedna gives none; the account works the same either way.

Every request to Sedna waits its turn in the account's Request pace (D-96): Normal, every account's until an owner or
admin chooses Gentle or Fast, sends at most 40 a second of the 100 Sedna allows per key or address, which the
organisation's other programs may share. A busy answer (429) holds every server's requests off for as long as Sedna
asks, and the bot says Sedna is busy and when to try again; a turn the pace gives more than 20 s later is said as the
pace ("Keeping to your Request pace for Sedna: next request in …"), never as Sedna being busy.

### The five-minute test, on a real tenant

Needs a Sedna organisation, credentials that may at least read (COMPANY_READ, USER_READ, TEAM_READ, MESSAGE_READ, EVENT_READ, CATEGORYTAG_READ, JOBREFERENCE_READ, COMMENT_READ, DOCUMENT_READ, TEMPLATE_READ and CONTACT_READ), and a Mercbot home whose owner's email is a Sedna user's (else pick
yourself in step 1).

1. Connect: Connect accounts → Sedna → **Add to this home**, type the tenant (the *X* of X.sednanetwork.com), the client ID and
   secret, and **Save**. First a wrong secret: the form says Sedna didn't accept it, and nothing is saved. Then the
   right one: the account shows Connected, named by the company, and the note counts the people found by email.
   **Who you are in Sedna** names your user and your teams; with no match, find yourself and **This is me**. A
   credential without COMPANY_READ is named as missing it, not as wrong.
2. Read: "What came into my Sedna today?", then "Show me the messages on job VOY-123" (a real job reference) and
   "Read the first one with its comments." Real messages of your own teams only, with senders and dates.
3. Teams: as a person of the home in a different Sedna team (or after **That's not me** and picking a user in another
   team, confirmed by an owner), ask for a message id from step 2 that's only in your team: the bot says it isn't in
   their teams and shows nothing of it. A member who picks themselves reads nothing until an owner or admin confirms
   it under **People**. Also note whose the credential is (Sedna's docs don't say): if a person in a team the
   credential's maker isn't in reads their own team's mail, it reads the whole organisation; if they get nothing, it
   reads only as its maker.
4. Break: delete the credential on Sedna's API Credential Management page, wait for the hourly key to run out (or
   **Change credentials** with a wrong secret, which is refused and keeps the old ones), then ask the step 2 question
   again. The bot says Sedna isn't connected and that an owner or admin enters the credentials again; Connect accounts
   shows **Enter API credentials**. Then remove the account with its bin in Connect accounts (it forgets who each person
   is in Sedna too).
5. Verdict, as above. Also note what the real tenant answered where the documentation is silent: the events feed's
   order and how far back it goes, whether `filter[user.search]` finds people by email, whether a token can be
   asked for with read scopes only, and, if Sedna ever answers 429, whether it says how long to wait (Retry-After).

### Writes, on a real tenant (another five minutes)

Writes are real only in a copy with `APP_ENV=production`; any other copy makes every check, then logs the change
(`appEnv` in the server log) and says "logged, not done in Sedna". So first run steps 1 to 3 below in a test copy
against the real tenant: Sedna must show nothing new. Then run them in the live copy, in a Sedna team made for the
test (a test team with one test address of yours, or a team the organisation agrees can see a test message), and undo
what they did afterwards. The credential needs the read permissions above and MESSAGE_WRITE, MESSAGE_DELETE,
JOBREFERENCE_WRITE and CONTACT_WRITE.

1. Draft and send: "Reply to <a message in the test team>: say we'll confirm tomorrow." A Sedna draft card, from you
   and the team, "Re:" the subject, with the note that it goes out as a new message. Edit a word, **Send**: it folds
   to "Sent from Sedna", and the message is in the team's Sent in Sedna, from your user, with the original quoted.
   Check whether Sedna shows it in the conversation's thread or apart (the API has no answer field). In a test copy
   it folds to "Logged, not sent (test copy)" and Sedna has nothing. Then a second person of the home, who isn't the
   credential's maker, sends one the same way: Sedna must show their user as the sender. If it shows the maker (or
   refuses the send), Sedna ties the credential to its maker whatever `fromUser` says: stop writes for other people and
   record it in D-94.
2. Sort and assign: "Tag it <a tag>, link it to <a job reference>, and assign it to <a colleague in the team>." The
   tag and link happen; the assignment asks first (it notifies them) unless you said exactly that. Check in Sedna who
   it shows made the change (your user, or the API's). Then untag and unlink it by asking; unassign in Sedna itself.
3. Files, templates, contacts: "Save its attachments to my files", "Draft a message to me from the <template> template
   and attach the file you saved", "Add a contact Ana Test, ana@example.com". The files are in the bot's files under
   Sedna; the draft card shows the template's text and the file; the contact is in the team's contacts only after you
   asked for it. Delete the contact in Sedna afterwards.
4. Refusals: ask the bot to send as a colleague ("send it from Sam"): it sends only as you. Ask about a message of a
   team you're not in: nothing of it is shown and nothing changes. In a chat with another person in it, ask for a Sedna
   draft: the bot drafts as you, and the card is yours alone to send.
5. Routine: "Every 15 minutes, tag new mail in my team Test and draft a reply for me to check." Send a message to the
   team from outside, wait for the run: it's tagged and a draft card waits, nothing sent. Send 12 at once: the run
   says it looked at 10 and the next one carries on; all 12 are tagged in the end. Pause the routine afterwards.

Note what the tenant answered where the documentation is silent: the events feed's order, whether
`/event/latest`'s next link is the cursor after it, whether a draft's answer has `relationships.sender` and a null
`sentAt`, the id in the answers to `POST /message` and `POST /message/send`, whether `base64Content` upload works, who
tags and assignments show as made by, whether `PUT /contact` replaces the whole contact, and templates' teams.
