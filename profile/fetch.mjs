// Reads public GitHub data for the profile cards and saves it to profile/data/github.json.
// Needs GITHUB_TOKEN (the built-in Actions token is enough). Without one it exits quietly.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PROFILE = path.dirname(fileURLToPath(import.meta.url));
const config = JSON.parse(await fs.readFile(path.join(PROFILE, 'config.json'), 'utf8'));
const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;

if (!token) {
  console.log('No GITHUB_TOKEN set: skipping the fetch. The cards will use sample data.');
  process.exit(0);
}

async function gql(query, variables) {
  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: {
      Authorization: `bearer ${token}`,
      'Content-Type': 'application/json',
      'User-Agent': 'profile-cards',
    },
    body: JSON.stringify({ query, variables }),
  });
  const json = await res.json();
  if (!res.ok || json.errors) throw new Error(`GitHub API error: ${JSON.stringify(json.errors || json)}`);
  return json.data;
}

const USER_Q = `query($login:String!,$after:String){
  user(login:$login){
    name createdAt
    followers{totalCount}
    pullRequests{totalCount}
    issues{totalCount}
    repositories(first:100, after:$after, ownerAffiliations:OWNER, privacy:PUBLIC, isFork:false){
      totalCount
      pageInfo{hasNextPage endCursor}
      nodes{ name stargazerCount languages(first:20, orderBy:{field:SIZE, direction:DESC}){ edges{ size node{ name color } } } }
    }
  }
}`;

const YEAR_Q = `query($login:String!,$from:DateTime!,$to:DateTime!){
  user(login:$login){
    contributionsCollection(from:$from, to:$to){
      totalCommitContributions
      contributionCalendar{ weeks{ contributionDays{ date contributionCount contributionLevel } } }
    }
  }
}`;

const LEVELS = { NONE: 0, FIRST_QUARTILE: 1, SECOND_QUARTILE: 2, THIRD_QUARTILE: 3, FOURTH_QUARTILE: 4 };
const login = config.username;

// Profile, repos, stars and languages
let user;
const repos = [];
let after = null;
do {
  const data = await gql(USER_Q, { login, after });
  if (!data.user) throw new Error(`User ${login} not found`);
  user = data.user;
  repos.push(...user.repositories.nodes);
  after = user.repositories.pageInfo.hasNextPage ? user.repositories.pageInfo.endCursor : null;
} while (after);

const langs = new Map();
for (const repo of repos) {
  for (const { size, node } of repo.languages.edges) {
    const cur = langs.get(node.name) || { name: node.name, color: node.color, size: 0 };
    cur.size += size;
    langs.set(node.name, cur);
  }
}

// Contributions, one year at a time, from the year the account was made
const now = new Date();
const firstYear = new Date(user.createdAt).getUTCFullYear();
const days = new Map();
let commits = 0;
for (let y = firstYear; y <= now.getUTCFullYear(); y++) {
  const from = new Date(Date.UTC(y, 0, 1)).toISOString();
  const to = y === now.getUTCFullYear() ? now.toISOString() : new Date(Date.UTC(y, 11, 31, 23, 59, 59)).toISOString();
  const data = await gql(YEAR_Q, { login, from, to });
  const cc = data.user.contributionsCollection;
  commits += cc.totalCommitContributions;
  for (const week of cc.contributionCalendar.weeks) {
    for (const d of week.contributionDays) {
      days.set(d.date, { date: d.date, count: d.contributionCount, level: LEVELS[d.contributionLevel] ?? 0 });
    }
  }
}

// One continuous list of days, oldest first, up to today
const sorted = [...days.keys()].sort();
const today = now.toISOString().slice(0, 10);
const list = [];
for (let d = new Date(sorted[0] + 'T00:00:00Z'); ; d.setUTCDate(d.getUTCDate() + 1)) {
  const key = d.toISOString().slice(0, 10);
  if (key > today) break;
  list.push(days.get(key) || { date: key, count: 0, level: 0 });
}

const out = {
  fetchedAt: now.toISOString(),
  login,
  name: user.name,
  today,
  stats: {
    commits,
    prs: user.pullRequests.totalCount,
    issues: user.issues.totalCount,
    stars: repos.reduce((s, r) => s + r.stargazerCount, 0),
    repos: user.repositories.totalCount,
    followers: user.followers.totalCount,
  },
  languages: [...langs.values()].sort((a, b) => b.size - a.size),
  days: list,
};

await fs.mkdir(path.join(PROFILE, 'data'), { recursive: true });
await fs.writeFile(path.join(PROFILE, 'data', 'github.json'), JSON.stringify(out, null, 2));
console.log(`Saved profile/data/github.json: ${out.stats.commits} commits, ${repos.length} repos, ${list.length} days.`);
