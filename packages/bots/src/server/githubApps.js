import { ConnectedAppError, cappedBody, hasDotSegment, troubleAt, unanswered } from "./connectedApps.js";

// Bots using the person's connected GitHub account (D-31): finding and reading issues and pull
// requests, with their comments, reviews and test results, and commenting once approved. Real
// coding work goes to a dedicated coding service, not to these tools. Every request goes through the account's own
// fetch (`key`, an AppKey), in its Request pace (D-96).

const API = "https://api.github.com";

/** What every request to GitHub's API sends: the account's key, and the API version Mercbot reads. */
const headersFor = (key) => ({
  authorization: `Bearer ${key.token}`,
  accept: "application/vnd.github+json",
  "x-github-api-version": "2022-11-28",
  "user-agent": "Mercbot"
});

/**
 * A path in the API, refused when a segment of it is "." or ".." (a repository, file path or id the model gave: hasDotSegment).
 * @param {string} path
 */
function apiUrl(path) {
  if (hasDotSegment(path)) {
    throw new ConnectedAppError("A repository, path or id can't be \".\" or \"..\".");
  }
  return `${API}${path}`;
}

async function call(key, path, options = {}) {
  const change = !["GET", "HEAD"].includes(String(options.method || "GET").toUpperCase());
  // No answer, or GitHub's own trouble (5xx), in Mercbot's words, never fetch's or GitHub's (connectedApps.js).
  const response = await key.fetch(apiUrl(path), {
    ...options,
    headers: { ...headersFor(key), ...(options.body ? { "content-type": "application/json" } : {}) },
    signal: AbortSignal.timeout(30000)
  }).catch((error) => {
    throw unanswered(error, "GitHub", { change });
  });
  if (response.status >= 500) throw troubleAt("GitHub", response.status, change);
  const body = await response.json().catch(() => ({}));
  if (response.status === 401) throw new ConnectedAppError("GitHub refused: the connection may need signing in again in Connect accounts.");
  if (response.status === 403 || response.status === 404) {
    throw new ConnectedAppError(
      body.message
        ? `GitHub: ${body.message}. The repository may not exist, or this account can't see it.`
        : "GitHub couldn't find that, or this account can't see it."
    );
  }
  if (!response.ok) throw new ConnectedAppError(body.message || `GitHub answered ${response.status}.`);
  return body;
}

const repoPath = (repo) => {
  if (!/^[\w.-]+\/[\w.-]+$/u.test(String(repo))) {
    throw new ConnectedAppError("Give the repository as owner/name, e.g. octocat/hello-world.");
  }
  return `/repos/${repo}`;
};

/** Issues and pull requests with GitHub's search words (is:pr is:open involves:name repo:owner/name…). */
export async function searchIssues(key, query) {
  const { items = [], total_count: total = 0 } = await call(
    key,
    `/search/issues?${new URLSearchParams({ q: query, sort: "updated", per_page: "15" })}`
  );
  return {
    total,
    items: items.map((item) => ({
      repo: item.repository_url.split("/repos/")[1],
      number: item.number,
      kind: item.pull_request ? "pull request" : "issue",
      title: item.title,
      state: item.state,
      author: item.user?.login,
      updated: item.updated_at,
      comments: item.comments,
      link: item.html_url
    }))
  };
}

// An issue's comments come oldest first, a page of COMMENTS_PAGE at a time; github_read shows the newest COMMENTS_SHOWN.
const COMMENTS_PAGE = 30;
const COMMENTS_SHOWN = 15;

/**
 * An issue's newest COMMENTS_SHOWN comments, oldest of them first: GitHub answers its comments oldest first, so past
 * the first page (`first`, asked with the issue) the newest are on its last page, with the one before it when the last
 * holds fewer than that, both asked together.
 * @param {object} key
 * @param {string} commentsAt the comments' address, with its page size
 * @param {number} count how many comments the issue says it has
 * @param {object[]} first the first page
 */
async function latestComments(key, commentsAt, count, first) {
  if (count <= first.length) return first.slice(-COMMENTS_SHOWN);
  const last = Math.ceil(count / COMMENTS_PAGE);
  const pages = [...new Set([count % COMMENTS_PAGE && count % COMMENTS_PAGE < COMMENTS_SHOWN ? last - 1 : last, last])];
  const read = await Promise.all(pages.map((page) => (page === 1 ? first : call(key, `${commentsAt}&page=${page}`))));
  return read.flat().slice(-COMMENTS_SHOWN);
}

/**
 * One issue or pull request: its text, the latest comments, and for a pull request its reviews,
 * whether it can merge, and how its checks (tests) went.
 */
export async function readIssue(key, repo, number) {
  const base = repoPath(repo);
  const commentsAt = `${base}/issues/${Number(number)}/comments?per_page=${COMMENTS_PAGE}`;
  // The issue and its comments' first page, then a pull request's own reads and reviews, are asked together: none needs
  // another.
  const [issue, first] = await Promise.all([call(key, `${base}/issues/${Number(number)}`), call(key, commentsAt)]);
  const comments = await latestComments(key, commentsAt, Number(issue.comments) || 0, first);
  const result = {
    kind: issue.pull_request ? "pull request" : "issue",
    title: issue.title,
    state: issue.state,
    author: issue.user?.login,
    text: String(issue.body || "").slice(0, 20000),
    comments: comments
      .map((comment) => ({ author: comment.user?.login, date: comment.created_at, text: String(comment.body || "").slice(0, 4000) })),
    link: issue.html_url
  };
  if (!issue.pull_request) return result;
  const [pull, reviews] = await Promise.all([
    call(key, `${base}/pulls/${Number(number)}`),
    call(key, `${base}/pulls/${Number(number)}/reviews?per_page=30`)
  ]);
  const { check_runs: checks = [] } = await call(key, `${base}/commits/${pull.head.sha}/check-runs?per_page=50`);
  return {
    ...result,
    branch: `${pull.head.ref} → ${pull.base.ref}`,
    merged: pull.merged,
    mergeable: pull.mergeable,
    changes: { files: pull.changed_files, additions: pull.additions, deletions: pull.deletions },
    reviews: reviews.map((review) => ({ author: review.user?.login, state: review.state, text: String(review.body || "").slice(0, 2000) })),
    checks: checks.map((check) => ({ name: check.name, status: check.status, result: check.conclusion }))
  };
}

export async function addComment(key, repo, number, text) {
  const comment = await call(key, `${repoPath(repo)}/issues/${Number(number)}/comments`, {
    method: "POST",
    body: JSON.stringify({ body: text })
  });
  return { link: comment.html_url };
}

/** How many pages of 100 events GitHub gives of a person's activity feed: its 300 latest, at most. */
const EVENT_PAGES = 3;

/**
 * The person's week on GitHub: first what waits on them (reviews asked of them, issues
 * and pull requests assigned to them, mentions), then what they did: commits per repository,
 * releases, new repositories and pull requests, from their own activity feed.
 */
export async function activity(key, { since }) {
  const from = new Date(since);
  // A since that isn't a date ("last monday") is said back to the bot, never a bare "Invalid time value".
  if (Number.isNaN(from.getTime())) throw new ConnectedAppError("Give since as a date, e.g. 2026-10-20.");
  const me = await call(key, "/user");
  const day = from.toISOString().slice(0, 10);
  const searches = [
    `is:open review-requested:${me.login}`,
    `is:open assignee:${me.login}`,
    `is:open mentions:${me.login} updated:>=${day}`
  ];
  const eventsPage = (page) => call(key, `/users/${encodeURIComponent(me.login)}/events?per_page=100&page=${page}`);
  // The three searches and the newest page of events are asked together: none needs another's answer.
  const [results, newest] = await Promise.all([Promise.all(searches.map((query) => searchIssues(key, query))), eventsPage(1)]);
  const attention = new Map();
  for (const [index, query] of searches.entries()) {
    for (const item of results[index].items) {
      if (!attention.has(item.link)) attention.set(item.link, { ...item, why: query.split(" ")[1].split(":")[0].replace("-", " ") });
    }
  }
  // Newest first, 100 a page, until a page reaches before `since`; GitHub keeps no more than EVENT_PAGES pages.
  const events = [];
  let reachedSince = false;
  for (let page = 1, found = newest; ; page += 1) {
    events.push(...found.filter((event) => new Date(event.created_at) >= from));
    reachedSince = found.length < 100 || found.some((event) => new Date(event.created_at) < from);
    if (reachedSince || page >= EVENT_PAGES) break;
    found = await eventsPage(page + 1);
  }
  const repos = new Map();
  const releases = [];
  const created = [];
  const pulls = [];
  for (const event of events) {
    const repo = event.repo?.name;
    const link = `https://github.com/${repo}`;
    if (event.type === "PushEvent") {
      const entry = repos.get(repo) || { repo, link, commits: 0, messages: [] };
      entry.commits += event.payload?.distinct_size ?? event.payload?.size ?? event.payload?.commits?.length ?? 1;
      entry.messages.push(...(event.payload?.commits || []).map((commit) => String(commit.message).split("\n")[0]).slice(0, 5));
      repos.set(repo, entry);
    } else if (event.type === "ReleaseEvent") {
      releases.push({
        repo,
        link: event.payload?.release?.html_url || link,
        version: event.payload?.release?.tag_name,
        date: event.created_at
      });
    } else if (event.type === "CreateEvent" && event.payload?.ref_type === "repository") {
      created.push({ repo, link, date: event.created_at });
    } else if (event.type === "PullRequestEvent" && ["opened", "closed"].includes(event.payload?.action)) {
      const pull = event.payload.pull_request;
      pulls.push({
        repo,
        title: pull?.title,
        link: pull?.html_url,
        what: event.payload.action === "closed" && pull?.merged ? "merged" : event.payload.action,
        date: event.created_at
      });
    }
  }
  const byRepo = [...repos.values()]
    .sort((a, b) => b.commits - a.commits)
    .map((entry) => ({ ...entry, messages: entry.messages.slice(0, 8) }));
  return {
    account: me.login,
    profile: me.html_url,
    since: day,
    attention: [...attention.values()],
    commits: byRepo.reduce((sum, entry) => sum + entry.commits, 0),
    byRepo,
    releases,
    newRepositories: created,
    pullRequests: pulls,
    ...(reachedSince
      ? {}
      : { incomplete: `GitHub keeps only a person's latest ${EVENT_PAGES * 100} events, and all of them are in this week: earlier activity in it isn't counted.` })
  };
}

// For the rest of GitHub (D-42, githubTools.js): the same call, GitHub's GraphQL (discussions and
// draft pull requests live only there), and text answers such as a run's log.
export { call as githubCall, repoPath };

export async function graphql(key, query, variables = {}) {
  const body = await call(key, "/graphql", { method: "POST", body: JSON.stringify({ query, variables }) });
  if (body.errors?.length) throw new ConnectedAppError(`GitHub: ${body.errors[0].message}`);
  return body.data;
}

/** How much of a text answer (a run's log) is read at most, and how much of its end the bot is given. */
const TEXT_MAX_BYTES = 50 * 1024 * 1024;
const TEXT_TAIL_CHARS = 20000;

/**
 * A text answer's end, its last 20,000 characters, which is where a log says what went wrong: only that end is held
 * as it arrives, and nothing past its first 50 MB is read; then the answer starts by saying so.
 */
export async function githubText(key, path) {
  const noAnswer = (error) => {
    throw unanswered(error, "GitHub");
  };
  const response = await key.fetch(apiUrl(path), {
    headers: headersFor(key),
    signal: AbortSignal.timeout(60000)
  }).catch(noAnswer);
  if (!response.ok) {
    // A refusal is said in GitHub's words by asking once more; its answer is never read as the data, even when the
    // second answer is fine.
    await response.body?.cancel().catch(() => {});
    await call(key, path);
    throw new ConnectedAppError(`GitHub answered ${response.status}.`);
  }
  const { data, cut } = await cappedBody(response, { max: TEXT_MAX_BYTES, cut: true, tail: TEXT_TAIL_CHARS * 4 }).catch(noAnswer);
  const text = data.toString("utf8").slice(-TEXT_TAIL_CHARS);
  return cut
    ? `[This log is over ${TEXT_MAX_BYTES / 1048576} MB, so only its first ${TEXT_MAX_BYTES / 1048576} MB were read; what follows is the end of those.]\n${text}`
    : text;
}
