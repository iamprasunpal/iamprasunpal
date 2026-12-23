// Draws the activity card on the profile, using GitHub's own numbers.
//
//   GITHUB_TOKEN=... node draw.mjs activity.svg [username]
//
// If GitHub cannot be reached or the answer looks wrong, it stops without
// writing anything, so the last good card stays in place.

import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const COLOURS = { background: '#1a1b27', title: '#70a5fd', text: '#38bdae', accent: '#bf91f3', line: '#414868' };
const TIME_ZONE = 'Asia/Kolkata';
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// Octicons by GitHub, MIT licence: https://github.com/primer/octicons
const ICONS = {
  contributions: 'M11.93 8.5a4.002 4.002 0 0 1-7.86 0H.75a.75.75 0 0 1 0-1.5h3.32a4.002 4.002 0 0 1 7.86 0h3.32a.75.75 0 0 1 0 1.5Zm-1.43-.75a2.5 2.5 0 1 0-5 0 2.5 2.5 0 0 0 5 0Z',
  repos: 'M2 2.5A2.5 2.5 0 0 1 4.5 0h8.75a.75.75 0 0 1 .75.75v12.5a.75.75 0 0 1-.75.75h-2.5a.75.75 0 0 1 0-1.5h1.75v-2h-8a1 1 0 0 0-.714 1.7.75.75 0 1 1-1.072 1.05A2.495 2.495 0 0 1 2 11.5Zm10.5-1h-8a1 1 0 0 0-1 1v6.708A2.486 2.486 0 0 1 4.5 9h8ZM5 12.25a.25.25 0 0 1 .25-.25h3.5a.25.25 0 0 1 .25.25v3.25a.25.25 0 0 1-.4.2l-1.45-1.087a.249.249 0 0 0-.3 0L5.4 15.7a.25.25 0 0 1-.4-.2Z',
  joined: 'M8 0a8 8 0 1 1 0 16A8 8 0 0 1 8 0ZM1.5 8a6.5 6.5 0 1 0 13 0 6.5 6.5 0 0 0-13 0Zm7-3.25v2.992l2.028.812a.75.75 0 0 1-.557 1.392l-2.5-1A.751.751 0 0 1 7 8.25v-3.5a.75.75 0 0 1 1.5 0Z',
  location: 'm12.596 11.596-3.535 3.536a1.5 1.5 0 0 1-2.122 0l-3.535-3.536a6.5 6.5 0 1 1 9.192-9.193 6.5 6.5 0 0 1 0 9.193Zm-1.06-8.132v-.001a5 5 0 1 0-7.072 7.072L8 14.07l3.536-3.534a5 5 0 0 0 0-7.072ZM8 9a2 2 0 1 1-.001-3.999A2 2 0 0 1 8 9Z',
};

async function ask(query, variables) {
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch('https://api.github.com/graphql', {
        method: 'POST',
        headers: { Authorization: `Bearer ${process.env.GITHUB_TOKEN}`, 'Content-Type': 'application/json', 'User-Agent': 'activity-card' },
        body: JSON.stringify({ query, variables }),
        signal: AbortSignal.timeout(20_000),
      });
      const body = await response.json();
      if (!response.ok || body.errors || !body.data?.user) {
        throw new Error(`GitHub answered ${response.status}: ${JSON.stringify(body.errors ?? body.message ?? body)}`);
      }
      return body.data.user;
    } catch (error) {
      if (attempt === 3) throw error;
      await new Promise((resolve) => setTimeout(resolve, attempt * 3_000));
    }
  }
}

/** The date and time in TIME_ZONE, kept in the UTC fields of a Date. */
export const localTime = (now) => new Date(`${now.toLocaleString('sv-SE', { timeZone: TIME_ZONE }).replace(' ', 'T')}Z`);

export async function load(login, today) {
  // Without exact dates, GitHub stops at midnight UTC and leaves out the latest hours.
  const from = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 11, 1)).toISOString();
  const to = `${today.toISOString().slice(0, 10)}T23:59:59Z`;
  const user = await ask(
    `query ($login: String!, $from: DateTime!, $to: DateTime!) {
      user(login: $login) {
        login name location createdAt
        repositories(privacy: PUBLIC, ownerAffiliations: OWNER) { totalCount }
        contributionsCollection(from: $from, to: $to) {
          contributionYears
          contributionCalendar { weeks { contributionDays { date contributionCount } } }
        }
      }
    }`,
    { login, from, to },
  );

  // GitHub gives at most one year at a time.
  const years = user.contributionsCollection.contributionYears;
  const totals = await ask(
    `query ($login: String!) {
      user(login: $login) {
        ${years.map((year) => `y${year}: contributionsCollection(from: "${year}-01-01T00:00:00Z", to: "${year}-12-31T23:59:59Z") { contributionCalendar { totalContributions } }`).join('\n')}
      }
    }`,
    { login },
  );

  return {
    name: user.name || user.login,
    location: user.location,
    joined: new Date(user.createdAt),
    repos: user.repositories.totalCount,
    contributions: Object.values(totals).reduce((sum, year) => sum + year.contributionCalendar.totalContributions, 0),
    days: user.contributionsCollection.contributionCalendar.weeks.flatMap((week) => week.contributionDays),
  };
}

/** Adds up the days of each of the last 12 months, oldest first. */
export function byMonth(days, today) {
  const months = Array.from({ length: 12 }, (_, i) => {
    const date = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 11 + i, 1));
    return { key: date.toISOString().slice(0, 7), label: MONTHS[date.getUTCMonth()], count: 0 };
  });
  for (const day of days) {
    const month = months.find(({ key }) => day.date.startsWith(key));
    if (month) month.count += day.contributionCount;
  }
  return months;
}

const escape = (text) => String(text).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const shorten = (text, length) => ([...text].length > length ? `${[...text].slice(0, length - 1).join('').trimEnd()}…` : text);
const count = (number, one, many) => `${number.toLocaleString('en-IN')} ${number === 1 ? one : many}`;

export function draw(user, today) {
  const age = new Date(today - user.joined).getUTCFullYear() - 1970;
  const rows = [
    ['contributions', count(user.contributions, 'contribution on GitHub', 'contributions on GitHub')],
    ['repos', count(user.repos, 'public repo', 'public repos')],
    ['joined', age < 1 ? 'Joined GitHub this year' : `Joined GitHub ${count(age, 'year', 'years')} ago`],
    ...(user.location ? [['location', shorten(user.location, 30)]] : []),
  ];

  const months = byMonth(user.days, today);
  const highest = Math.max(1, ...months.map((month) => month.count));
  const [left, top, bottom, step, width] = [322, 74, 158, 29, 18];
  const columns = months.map((month, i) => {
    const x = left + i * step;
    const middle = x + width / 2;
    const height = month.count === 0 ? 0 : Math.max(3, ((bottom - top) * month.count) / highest);
    const y = bottom - height;
    const r = Math.min(4, height);
    const f = (n) => +n.toFixed(1);
    // The busiest and the current month carry their number. The rest show their size only.
    const named = month.count > 0 && (month.count === highest || i === months.length - 1);
    return [
      height && `<path fill="${COLOURS.accent}" d="M${x} ${bottom}V${f(y + r)}q0 -${f(r)} ${f(r)} -${f(r)}h${f(width - 2 * r)}q${f(r)} 0 ${f(r)} ${f(r)}V${bottom}z"/>`,
      named && `<text x="${middle}" y="${f(y - 7)}" font-size="13" text-anchor="middle">${month.count.toLocaleString('en-IN')}</text>`,
      `<text x="${middle}" y="${bottom + 18}" font-size="12" text-anchor="middle">${month.label}</text>`,
    ].filter(Boolean).join('');
  });

  return `<svg xmlns="http://www.w3.org/2000/svg" width="700" height="200" viewBox="0 0 700 200" role="img" aria-labelledby="t">
<title id="t">${escape(user.name)}: ${rows.map(([, text]) => escape(text)).join(', ')}</title>
<!-- Drawn ${today.toISOString().slice(0, 10)} -->
<rect width="700" height="200" rx="5" fill="${COLOURS.background}"/>
<g font-family="'Segoe UI', Ubuntu, 'Helvetica Neue', Helvetica, Arial, sans-serif" fill="${COLOURS.text}">
<text x="30" y="44" font-size="22" fill="${COLOURS.title}">${escape(shorten(user.name, 22))}</text>
${rows.map(([icon, text], i) => `<path transform="translate(30 ${64 + i * 28})" fill="${COLOURS.accent}" d="${ICONS[icon]}"/><text x="54" y="${77 + i * 28}" font-size="14">${escape(text)}</text>`).join('\n')}
<text x="${left + 12 * step - (step - width)}" y="40" font-size="13" text-anchor="end">Contributions each month</text>
<path stroke="${COLOURS.line}" d="M${left - 6} ${bottom + 0.5}H${left + 12 * step - (step - width) + 6}"/>
${columns.join('\n')}
</g>
</svg>
`;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [file, login = process.env.GITHUB_REPOSITORY_OWNER] = process.argv.slice(2);
  if (!file || !login || !process.env.GITHUB_TOKEN) throw new Error('Usage: GITHUB_TOKEN=... node draw.mjs file.svg username');
  const today = localTime(new Date());
  writeFileSync(file, draw(await load(login, today), today));
}
