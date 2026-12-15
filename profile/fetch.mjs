// Reads public GitHub data for the profile cards and saves it to profile/data/github.json.
import { readFile, writeFile, mkdir } from 'node:fs/promises';

const root = new URL('../', import.meta.url);
const config = JSON.parse(await readFile(new URL('profile/config.json', root), 'utf8'));
const token = process.env.GITHUB_TOKEN;
if (!token) {
  console.log('No GITHUB_TOKEN set: skipping fetch. The cards will use sample data.');
  process.exit(0);
}

async function gql(query, variables = {}) {
  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: { Authorization: 'bearer ' + token, 'Content-Type': 'application/json', 'User-Agent': 'profile-cards' },
    body: JSON.stringify({ query, variables }),
  });
  const json = await res.json();
  if (!res.ok || json.errors) throw new Error('GraphQL error: ' + JSON.stringify(json.errors || json));
  return json.data;
}

const login = config.username;
const main = await gql(`query($login: String!) {
  user(login: $login) {
    login name createdAt
    followers { totalCount }
    pullRequests { totalCount }
    issues { totalCount }
    contributionsCollection {
      contributionYears
      contributionCalendar { totalContributions weeks { contributionDays { date contributionCount weekday } } }
    }
    repositories(first: 100, ownerAffiliations: OWNER, privacy: PUBLIC, isFork: false) {
      totalCount
      nodes { name stargazerCount languages(first: 20, orderBy: { field: SIZE, direction: DESC }) { edges { size node { name color } } } }
    }
  }
}`, { login });

const u = main.user;
let commits = 0;
for (const year of u.contributionsCollection.contributionYears) {
  const d = await gql(`query($login: String!, $from: DateTime!, $to: DateTime!) {
    user(login: $login) { contributionsCollection(from: $from, to: $to) { totalCommitContributions restrictedContributionsCount } }
  }`, { login, from: year + '-01-01T00:00:00Z', to: year + '-12-31T23:59:59Z' });
  commits += d.user.contributionsCollection.totalCommitContributions;
}

const langs = {};
let stars = 0;
for (const r of u.repositories.nodes) {
  stars += r.stargazerCount;
  for (const e of r.languages.edges) {
    langs[e.node.name] ??= { size: 0, color: e.node.color };
    langs[e.node.name].size += e.size;
  }
}
const days = u.contributionsCollection.contributionCalendar.weeks.flatMap(w => w.contributionDays).map(d => ({ date: d.date, count: d.contributionCount, weekday: d.weekday }));

const data = {
  fetchedAt: new Date().toISOString(),
  login: u.login,
  stats: { commits, pullRequests: u.pullRequests.totalCount, issues: u.issues.totalCount, stars, repos: u.repositories.totalCount, followers: u.followers.totalCount },
  languages: Object.entries(langs).map(([name, v]) => ({ name, size: v.size, color: v.color })).sort((a, b) => b.size - a.size),
  calendar: { total: u.contributionsCollection.contributionCalendar.totalContributions, days },
};
await mkdir(new URL('profile/data/', root), { recursive: true });
await writeFile(new URL('profile/data/github.json', root), JSON.stringify(data, null, 2));
console.log('Saved profile/data/github.json:', JSON.stringify(data.stats));
