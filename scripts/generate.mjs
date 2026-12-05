#!/usr/bin/env node
// Builds the animated and data-driven SVGs used by the profile README.
//   node scripts/generate.mjs            -> fetch live data from GitHub, write assets/*.svg
//   GITHUB_TOKEN / GH_TOKEN               -> token used for the GraphQL API
//   PROFILE_LOGIN                         -> account to render (default: repo owner)
// No dependencies: Node 20+.

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "assets");
const LOGIN = process.env.PROFILE_LOGIN || "ganeshadhikarisrinivas";
const TOKEN = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;

// ---------------------------------------------------------------------------
// Palettes: night = agentn.co / crownfund.co dark, morning = their paper theme
// ---------------------------------------------------------------------------
const THEMES = {
  dark: {
    bg: "#070708",
    fg: "#F5F5F7",
    muted: "#8E8E98",
    faint: "rgba(255,255,255,0.38)",
    line: "rgba(255,255,255,0.09)",
    card: "rgba(255,255,255,0.03)",
    board: "rgba(255,255,255,0.06)",
    snake: "#F5F5F7",
    accent: "#6ACCD8",
    ramp: ["#122039", "#1d4a6b", "#408BB1", "#6ACCD8", "#7CDCE4"],
    glow: "rgba(106,204,216,0.16)",
    isoTop: 1.0,
    isoLeft: 0.72,
    isoRight: 0.52,
    isoBase: "rgba(255,255,255,0.07)",
  },
  light: {
    bg: "#FAF9F6",
    fg: "#0A0A0C",
    muted: "#68686F",
    faint: "rgba(10,10,12,0.4)",
    line: "rgba(10,10,12,0.09)",
    card: "rgba(10,10,12,0.03)",
    board: "rgba(10,10,12,0.06)",
    snake: "#0A0A0C",
    accent: "#1F8F9E",
    ramp: ["#cfe4ea", "#8fc6d2", "#3fa3b3", "#1f8f9e", "#2f7697"],
    glow: "rgba(31,143,158,0.12)",
    isoTop: 1.0,
    isoLeft: 0.82,
    isoRight: 0.66,
    isoBase: "rgba(10,10,12,0.06)",
  },
};

const SANS = "Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', 'Helvetica Neue', Arial, sans-serif";
const SERIF = "'Instrument Serif', 'Iowan Old Style', Georgia, 'Times New Roman', serif";
const MONO = "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const fmt = (n) => (n >= 10000 ? `${(n / 1000).toFixed(1)}k` : n.toLocaleString("en-GB"));
const r1 = (n) => Math.round(n * 10) / 10;

// ---------------------------------------------------------------------------
// Data
// ---------------------------------------------------------------------------
async function gql(query, variables) {
  const res = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json", "User-Agent": "profile-readme" },
    body: JSON.stringify({ query, variables }),
  });
  const json = await res.json();
  if (!res.ok || json.errors) throw new Error(JSON.stringify(json.errors || json));
  return json.data;
}

async function fetchData() {
  if (!TOKEN) throw new Error("Set GITHUB_TOKEN or GH_TOKEN");
  const repos = [];
  let after = null;
  let user;
  do {
    const d = await gql(
      `query($login:String!,$after:String){user(login:$login){
        login name createdAt followers{totalCount}
        repositoriesContributedTo(includeUserRepositories:false,contributionTypes:[COMMIT,PULL_REQUEST,ISSUE]){totalCount}
        contributionsCollection{
          totalCommitContributions totalIssueContributions totalPullRequestContributions
          totalPullRequestReviewContributions totalRepositoryContributions restrictedContributionsCount
          contributionCalendar{totalContributions weeks{contributionDays{date weekday contributionCount}}}
        }
        repositories(first:100,after:$after,ownerAffiliations:OWNER,orderBy:{field:CREATED_AT,direction:ASC}){
          totalCount pageInfo{hasNextPage endCursor}
          nodes{name createdAt isFork stargazerCount forkCount
            languages(first:10,orderBy:{field:SIZE,direction:DESC}){edges{size node{name color}}}}
        }}}`,
      { login: LOGIN, after },
    );
    user = d.user;
    repos.push(...user.repositories.nodes);
    after = user.repositories.pageInfo.hasNextPage ? user.repositories.pageInfo.endCursor : null;
  } while (after);

  const cc = user.contributionsCollection;
  const days = cc.contributionCalendar.weeks.flatMap((w, wi) =>
    w.contributionDays.map((d) => ({ ...d, week: wi })),
  );

  const langs = new Map();
  for (const r of repos)
    for (const e of r.languages.edges) {
      const cur = langs.get(e.node.name) || { name: e.node.name, color: e.node.color || "#888", size: 0 };
      cur.size += e.size;
      langs.set(e.node.name, cur);
    }

  return {
    login: user.login,
    name: user.name || user.login,
    createdAt: user.createdAt,
    followers: user.followers.totalCount,
    contributedTo: user.repositoriesContributedTo.totalCount,
    repoCount: user.repositories.totalCount,
    firstRepo: repos[0] ? { name: repos[0].name, createdAt: repos[0].createdAt } : null,
    stars: repos.reduce((s, r) => s + r.stargazerCount, 0),
    forks: repos.reduce((s, r) => s + r.forkCount, 0),
    totals: {
      commits: cc.totalCommitContributions,
      issues: cc.totalIssueContributions,
      prs: cc.totalPullRequestContributions,
      reviews: cc.totalPullRequestReviewContributions,
      repos: cc.totalRepositoryContributions,
      private: cc.restrictedContributionsCount,
      all: cc.contributionCalendar.totalContributions,
    },
    days,
    weeks: cc.contributionCalendar.weeks.length,
    languages: [...langs.values()].sort((a, b) => b.size - a.size),
  };
}

function levels(days) {
  // Quartiles of non-zero days, like GitHub's own calendar.
  const nz = days.map((d) => d.contributionCount).filter(Boolean).sort((a, b) => a - b);
  const q = (p) => nz[Math.min(nz.length - 1, Math.floor(p * nz.length))] || 1;
  const cuts = [q(0.25), q(0.5), q(0.75)];
  return (n) => (n === 0 ? 0 : n <= cuts[0] ? 1 : n <= cuts[1] ? 2 : n <= cuts[2] ? 3 : 4);
}

function streaks(days) {
  let longest = 0, run = 0;
  for (const d of days) {
    run = d.contributionCount ? run + 1 : 0;
    longest = Math.max(longest, run);
  }
  let current = 0;
  for (let i = days.length - 1; i >= 0; i--) {
    if (days[i].contributionCount) current++;
    else if (i === days.length - 1) continue; // today may still be empty
    else break;
  }
  return { longest, current };
}

// ---------------------------------------------------------------------------
// Snake: the grid snake (BFS to food, flood-fill fallback, tail fade,
// three death blinks) simulated on the contribution calendar, then baked
// into a looping CSS animation so it runs inside a README <img>.
// ---------------------------------------------------------------------------
const STEPS = [[1, 0], [-1, 0], [0, 1], [0, -1]];

function simulateSnake(cols, rows, foodCells, { startLength = 3, growth = 1, maxLength = 28, maxSteps = 4000 } = {}) {
  const idx = (c, r) => r * cols + c;
  const colOf = (i) => i % cols;
  const rowOf = (i) => Math.floor(i / cols);
  const neighbours = (cell) => {
    const out = [];
    for (const [dx, dy] of STEPS) {
      const nc = colOf(cell) + dx, nr = rowOf(cell) + dy;
      if (nc >= 0 && nr >= 0 && nc < cols && nr < rows) out.push(idx(nc, nr));
    }
    return out;
  };

  const food = new Set(foodCells);
  let snake = [];
  const startRow = Math.floor(rows / 2);
  for (let i = 0; i < startLength; i++) snake.push(idx(Math.max(0, startLength - 1 - i), startRow));
  food.forEach((f) => snake.includes(f) && food.delete(f));

  // Shortest path from `from` to any cell in `goals`, avoiding `walls`. Returns the cells after `from`.
  function bfs(from, goals, walls) {
    const prev = new Map([[from, -1]]);
    let frontier = [from];
    while (frontier.length) {
      const next = [];
      for (const cell of frontier)
        for (const n of neighbours(cell)) {
          if (prev.has(n) || (walls.has(n) && !goals.has(n))) continue;
          prev.set(n, cell);
          if (goals.has(n)) {
            const path = [];
            for (let at = n; at !== from; at = prev.get(at)) path.unshift(at);
            return path;
          }
          next.push(n);
        }
      frontier = next;
    }
    return null;
  }
  // After following `path` (eating at its end), can the head still reach the tail?
  function safeAfter(path) {
    let body = [...snake];
    path.forEach((cell, i) => {
      body.unshift(cell);
      if (i === path.length - 1 && food.has(cell)) {
        for (let g = 1; g < Math.max(1, growth); g++) body.push(body[body.length - 1]);
        if (body.length > maxLength) body.length = maxLength;
      } else body.pop();
    });
    if (body.length < 3) return true;
    const tail = body[body.length - 1];
    return !!bfs(body[0], new Set([tail]), new Set(body.slice(0, -1)));
  }
  const walls = () => new Set(snake.slice(0, -1));
  function room(from) {
    const w = walls(), seen = new Set([from]);
    let frontier = [from], count = 0;
    while (frontier.length) {
      const next = [];
      for (const cell of frontier) {
        count++;
        for (const n of neighbours(cell)) if (!seen.has(n) && !w.has(n)) (seen.add(n), next.push(n));
      }
      frontier = next;
    }
    return count;
  }
  function nextMove(desperate) {
    const head = snake[0], w = walls();
    // 1. Shortest path to food, if the snake can still reach its tail afterwards.
    const toFood = bfs(head, food, w);
    if (toFood && (desperate || safeAfter(toFood))) return toFood[0];
    // 2. Otherwise stall safely: the free neighbour farthest from food that still reaches the tail.
    const tail = snake[snake.length - 1];
    let best = -1, bestScore = -Infinity;
    for (const n of neighbours(head)) {
      if (w.has(n) && n !== tail) continue;
      if (food.has(n) && !safeAfter([n])) continue;
      const okTail = safeAfter([n]);
      const d = (bfs(n, food, w) || []).length;
      const score = (okTail ? 1e6 : 0) + room(n) * 100 + d;
      if (score > bestScore) (bestScore = score, best = n);
    }
    return best >= 0 ? best : toFood ? toFood[0] : -1;
  }

  const frames = [{ body: [...snake], eaten: null }];
  let sinceMeal = 0;
  for (let s = 0; s < maxSteps && food.size; s++) {
    // Circling without eating for too long means no safe route exists: take the risk.
    const target = nextMove(sinceMeal > cols * rows);
    if (target < 0) break; // trapped: death blink ends the loop
    snake.unshift(target);
    let eaten = null;
    if (food.has(target)) {
      eaten = target;
      food.delete(target);
      sinceMeal = 0;
      const tail = snake[snake.length - 1];
      for (let i = 1; i < Math.max(1, growth); i++) snake.push(tail);
      if (snake.length > maxLength) snake.length = maxLength;
    } else (snake.pop(), sinceMeal++);
    frames.push({ body: [...snake], eaten });
  }
  return { frames, colOf, rowOf };
}

function snakeSvg(data, theme, opts = {}) {
  const t = THEMES[theme];
  const cell = 11, gap = 3, pitch = cell + gap;
  const cols = data.weeks, rows = 7;
  const padX = 36, padTop = 54, padBottom = 40;
  const W = padX * 2 + cols * pitch - gap;
  const H = padTop + rows * pitch - gap + padBottom;
  const lvl = levels(data.days);
  const at = (c, r) => data.days.find((d) => d.week === c && d.weekday === r);

  const foodCells = data.days.filter((d) => d.contributionCount).map((d) => d.weekday * cols + d.week);
  const { frames, colOf, rowOf } = simulateSnake(cols, rows, foodCells, opts);

  const stepMs = opts.stepMs || 110;
  const BLINKS = 3, blinkFrames = 4; // each blink: on 2 frames, off 2 frames, then a short pause
  const runN = frames.length;
  const N = runN + BLINKS * blinkFrames + 6;
  const dur = (N * stepMs) / 1000;
  const pct = (f) => r1((f / N) * 100 * 1000) / 1000;
  const maxLen = Math.max(...frames.map((f) => f.body.length));
  const x = (c) => padX + c * pitch;
  const y = (r) => padTop + r * pitch;

  // Head path: one keyframes block, each segment replays it with a lag.
  // Path entry k = head cell at frame k; segment i at frame f sits at head[f - i].
  const head = frames.map((f) => f.body[0]);
  // Before the run starts, segment i sits where the starting body was.
  const startBody = frames[0].body;
  const fullPath = [...startBody.slice(1).reverse(), ...head]; // index shift = startBody.length - 1
  const shift = startBody.length - 1;
  const last = head[head.length - 1];
  let kf = "@keyframes p{";
  for (let k = 0; k < fullPath.length; k++) {
    const cellAt = fullPath[k];
    kf += `${pct(k)}%{transform:translate(${x(colOf(cellAt))}px,${y(rowOf(cellAt))}px)}`;
  }
  // Path is padded with the last cell so lagging segments park on it.
  kf += `100%{transform:translate(${x(colOf(last))}px,${y(rowOf(last))}px)}}`;

  // Length over time -> which segments are visible on which frames.
  const segStyles = [];
  const segRects = [];
  for (let i = 0; i < maxLen; i++) {
    const firstFrame = frames.findIndex((f) => f.body.length > i);
    const alpha = r1((1 - (maxLen > 1 ? i / (maxLen - 1) : 0) * 0.62) * 100) / 100;
    let v = `@keyframes v${i}{0%{opacity:0}`;
    if (firstFrame > 0) v += `${pct(firstFrame) - 0.001}%{opacity:0}`;
    v += `${pct(Math.max(0, firstFrame))}%{opacity:${alpha}}`;
    for (let b = 0; b < BLINKS; b++) {
      const f0 = runN + b * blinkFrames;
      v += `${pct(f0)}%{opacity:0}${pct(f0 + 2)}%{opacity:${alpha}}`;
    }
    v += `${pct(runN + BLINKS * blinkFrames)}%{opacity:0}100%{opacity:0}}`;
    segStyles.push(v);
    // Segment i at frame f shows fullPath[f + shift - i], so it runs (shift - i) frames ahead.
    const delay = -Math.round((shift - i) * stepMs) / 1000;
    segRects.push(
      `<rect class="s" width="${cell}" height="${cell}" rx="2.5" opacity="0" style="animation:p ${dur}s steps(1,end) ${delay}s infinite backwards,v${i} ${dur}s steps(1,end) infinite"/>`,
    );
  }

  // Food: contribution cells disappear when eaten and come back on reset.
  const eatenAt = new Map();
  frames.forEach((f, k) => f.eaten !== null && eatenAt.set(f.eaten, k));
  let foodCss = "";
  let grid = "";
  let fi = 0;
  for (let c = 0; c < cols; c++)
    for (let r = 0; r < rows; r++) {
      const d = at(c, r);
      if (!d) continue;
      grid += `<rect x="${x(c)}" y="${y(r)}" width="${cell}" height="${cell}" rx="2.5" fill="${t.board}"/>`;
      const l = lvl(d.contributionCount);
      if (!l) continue;
      const id = r * cols + c;
      const k = eatenAt.get(id);
      const cls = k !== undefined ? ` class="f${fi}"` : "";
      if (k !== undefined) {
        foodCss += `.f${fi}{animation:f${fi} ${dur}s steps(1,end) infinite}@keyframes f${fi}{0%{opacity:1}${pct(k)}%{opacity:0}${pct(runN + BLINKS * blinkFrames)}%{opacity:1}}`;
        fi++;
      }
      grid += `<rect${cls} x="${x(c)}" y="${y(r)}" width="${cell}" height="${cell}" rx="2.5" fill="${t.ramp[l]}"><title>${d.date}: ${d.contributionCount} contributions</title></rect>`;
    }

  // Month labels and weekday ticks, GitHub-style.
  let labels = "";
  let lastMonth = -1;
  for (let c = 0; c < cols; c++) {
    const d = at(c, 0) || at(c, 6);
    if (!d) continue;
    const m = new Date(d.date + "T00:00:00Z").getUTCMonth();
    if (m !== lastMonth && c < cols - 2) {
      if (lastMonth !== -1 || c < 2)
        labels += `<text x="${x(c)}" y="${padTop - 10}" class="m">${["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][m]}</text>`;
      lastMonth = m;
    }
  }
  labels += ["Mon", "Wed", "Fri"].map((w, i) => `<text x="${padX - 8}" y="${y(1 + i * 2) + cell - 2}" class="m" text-anchor="end">${w}</text>`).join("");

  const s = streaks(data.days);
  const legend = [0, 1, 2, 3, 4]
    .map((l, i) => `<rect x="${W - padX - 5 * 14 + i * 14 + 3}" y="${H - 24}" width="${cell}" height="${cell}" rx="2.5" fill="${l ? t.ramp[l] : t.board}"/>`)
    .join("");

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(data.name)}: ${data.totals.all} contributions in the last year, eaten by a snake">
<style>
.m{font:500 10px ${MONO};fill:${t.muted};letter-spacing:.02em}
.h{font:500 10px ${MONO};fill:${t.muted};letter-spacing:.14em}
.hv{fill:${t.fg}}
.s{fill:${t.snake}}
${kf}
${segStyles.join("\n")}
${foodCss}
.dot{animation:pulse 2s ease-in-out infinite}@keyframes pulse{0%,100%{opacity:1}50%{opacity:.3}}
@media (prefers-reduced-motion: reduce){.s,.dot,[class^=f]{animation:none!important}.s{opacity:0}}
</style>
<rect width="${W}" height="${H}" rx="16" fill="${t.bg}"/>
<rect x=".5" y=".5" width="${W - 1}" height="${H - 1}" rx="15.5" fill="none" stroke="${t.line}"/>
<circle class="dot" cx="${padX + 3}" cy="21" r="3" fill="${t.accent}"/>
<text x="${padX + 14}" y="25" class="h">LIVE · <tspan class="hv">${fmt(data.totals.all)}</tspan> CONTRIBUTIONS IN THE LAST YEAR · <tspan class="hv">${s.longest}</tspan>-DAY LONGEST STREAK</text>
${labels}
${grid}
${segRects.join("\n")}
<text x="${padX}" y="${H - 15}" class="m">f(commit) = food</text>
<text x="${W - padX - 5 * 14 - 8}" y="${H - 15}" class="m" text-anchor="end">Less</text>${legend}<text x="${W - padX + 6}" y="${H - 15}" class="m">More</text>
</svg>`;
}

// ---------------------------------------------------------------------------
// Overview card (identity + numbers + weekday rhythm + languages)
// ---------------------------------------------------------------------------
function yearsSince(iso) {
  return Math.floor((Date.now() - new Date(iso).getTime()) / (365.25 * 864e5));
}

function overviewSvg(data, theme) {
  const t = THEMES[theme];
  const W = 880, H = 300;
  const s = streaks(data.days);
  const active = data.days.filter((d) => d.contributionCount).length;
  const joined = new Date(data.createdAt);
  const joinedStr = joined.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

  // Left: identity
  let left = `
<text x="36" y="52" class="eyebrow">OVERVIEW</text>
<text x="36" y="92" class="title">${esc(data.name.split(" ")[0])}</text>
<text x="36" y="124" class="title">${esc(data.name.split(" ").slice(1).join(" "))}</text>
<text x="36" y="148" class="mono">@${esc(data.login)}</text>`;
  const facts = [
    ["Joined", `${joinedStr} · ${yearsSince(data.createdAt)} years`],
    ["Repositories", `${data.repoCount} owned`],
    ["Stars · Forks", `${fmt(data.stars)} · ${fmt(data.forks)}`],
    ["Followers", fmt(data.followers)],
  ];
  facts.forEach(([k, v], i) => {
    const yy = 184 + i * 24;
    left += `<text x="36" y="${yy}" class="k">${k}</text><text x="300" y="${yy}" class="v" text-anchor="end">${esc(v)}</text>`;
    left += `<line x1="36" x2="300" y1="${yy + 9}" y2="${yy + 9}" stroke="${t.line}"/>`;
  });

  // Middle: big numbers + weekday rhythm
  const mx = 344;
  const big = [
    [fmt(data.totals.all), "contributions / yr"],
    [String(active), "active days"],
    [String(s.longest), "longest streak"],
  ];
  let mid = `<text x="${mx}" y="52" class="eyebrow">RHYTHM</text>`;
  big.forEach(([n, l], i) => {
    const xx = mx + i * 104;
    mid += `<text x="${xx}" y="98" class="big">${n}</text><text x="${xx}" y="118" class="k">${l}</text>`;
  });
  const byDay = Array(7).fill(0);
  for (const d of data.days) byDay[d.weekday] += d.contributionCount;
  const maxDay = Math.max(1, ...byDay);
  const names = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const bw = 26, bgap = 18, baseY = 262, bh = 96;
  byDay.forEach((v, i) => {
    const h = Math.max(2, (v / maxDay) * bh);
    const xx = mx + i * (bw + bgap);
    mid += `<rect x="${xx}" y="${baseY - bh}" width="${bw}" height="${bh}" rx="5" fill="${t.card}"/>`;
    mid += `<rect class="bar" style="animation-delay:${i * 70}ms" x="${xx}" y="${baseY - h}" width="${bw}" height="${h}" rx="5" fill="${v === maxDay ? t.accent : t.ramp[2]}"/>`;
    mid += `<text x="${xx + bw / 2}" y="${baseY - h - 7}" class="tiny" text-anchor="middle">${v}</text>`;
    mid += `<text x="${xx + bw / 2}" y="${baseY + 16}" class="tiny" text-anchor="middle">${names[i]}</text>`;
  });

  // Right: languages bar + legend
  const rx = 668, rw = 176;
  let right = `<text x="${rx}" y="52" class="eyebrow">LANGUAGES</text>`;
  const total = data.languages.reduce((a, l) => a + l.size, 0) || 1;
  const top = data.languages.slice(0, 7);
  const other = total - top.reduce((a, l) => a + l.size, 0);
  const parts = [...top, ...(other > 0 ? [{ name: "Other", size: other, color: t.muted }] : [])];
  let cx = rx;
  right += `<clipPath id="lb"><rect x="${rx}" y="80" width="${rw}" height="8" rx="4"/></clipPath><g clip-path="url(#lb)">`;
  for (const p of parts) {
    const w = (p.size / total) * rw;
    right += `<rect x="${r1(cx)}" y="80" width="${r1(w + 0.5)}" height="8" fill="${p.color}"/>`;
    cx += w;
  }
  right += `</g>`;
  parts.forEach((p, i) => {
    const yy = 118 + i * 21;
    right += `<circle cx="${rx + 4}" cy="${yy - 4}" r="4" fill="${p.color}"/><text x="${rx + 16}" y="${yy}" class="k">${esc(p.name)}</text><text x="${rx + rw}" y="${yy}" class="tiny" text-anchor="end">${r1((p.size / total) * 100)}%</text>`;
  });

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="GitHub overview for ${esc(data.login)}">
<style>
.eyebrow{font:500 10px ${MONO};fill:${t.muted};letter-spacing:.16em}
.title{font:italic 400 30px ${SERIF};fill:${t.fg}}
.mono{font:400 12px ${MONO};fill:${t.muted}}
.k{font:400 12.5px ${SANS};fill:${t.muted}}
.v{font:500 12.5px ${SANS};fill:${t.fg}}
.big{font:600 30px ${SANS};fill:${t.fg};letter-spacing:-.02em}
.tiny{font:400 10px ${MONO};fill:${t.muted}}
.bar{transform-box:fill-box;transform-origin:bottom;animation:grow .9s cubic-bezier(.16,1,.3,1) both}
@keyframes grow{from{transform:scaleY(0)}to{transform:scaleY(1)}}
@media (prefers-reduced-motion: reduce){.bar{animation:none}}
</style>
<rect width="${W}" height="${H}" rx="16" fill="${t.bg}"/>
<rect x=".5" y=".5" width="${W - 1}" height="${H - 1}" rx="15.5" fill="none" stroke="${t.line}"/>
<line x1="322" x2="322" y1="32" y2="${H - 32}" stroke="${t.line}"/>
<line x1="646" x2="646" y1="32" y2="${H - 32}" stroke="${t.line}"/>
${left}
${mid}
${right}
</svg>`;
}

// ---------------------------------------------------------------------------
// Insights card: isometric calendar, activity radar, language donut
// ---------------------------------------------------------------------------
function shade(hex, f) {
  const n = parseInt(hex.slice(1), 16);
  const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => Math.round(v * f));
  return `rgb(${c.join(",")})`;
}

function insightsSvg(data, theme) {
  const t = THEMES[theme];
  const W = 880, H = 560;
  const lvl = levels(data.days);
  const max = Math.max(1, ...data.days.map((d) => d.contributionCount));

  // Isometric calendar: week runs down-right, weekday runs down-left.
  const size = 7.2, ox = 78, oy = 122;
  const iso = (c, r) => [ox + (c - r) * size * 0.866 + r * 0, oy + (c + r) * size * 0.5];
  const cells = [...data.days].sort((a, b) => a.week + a.weekday - (b.week + b.weekday) || a.week - b.week);
  let cal = "";
  for (const d of cells) {
    const [px, py] = iso(d.week + d.weekday * 0.0, d.weekday);
    const l = lvl(d.contributionCount);
    const h = d.contributionCount ? 4 + Math.sqrt(d.contributionCount / max) * 62 : 1.2;
    const base = l ? t.ramp[l] : null;
    const top = base ? base : t.isoBase;
    const left = base ? shade(base, t.isoLeft) : t.isoBase;
    const right = base ? shade(base, t.isoRight) : t.isoBase;
    const hw = size * 0.866 - 0.6, hh = size * 0.5 - 0.35;
    const T = [px, py - h], L = [px - hw, py - h + hh], B = [px, py - h + 2 * hh], R = [px + hw, py - h + hh];
    const P = (pts) => pts.map((p) => `${r1(p[0])},${r1(p[1])}`).join(" ");
    const delay = Math.round(d.week * 18);
    cal += `<g class="${l ? "col" : ""}"${l ? ` style="animation-delay:${delay}ms"` : ""}><title>${d.date}: ${d.contributionCount}</title>`;
    if (l) {
      cal += `<polygon points="${P([L, B, [B[0], B[1] + h], [L[0], L[1] + h]])}" fill="${left}"/>`;
      cal += `<polygon points="${P([B, R, [R[0], R[1] + h], [B[0], B[1] + h]])}" fill="${right}"/>`;
    }
    cal += `<polygon points="${P([T, R, B, L])}" fill="${top}"/></g>`;
  }

  // Radar: Commit, Issue, PullReq, Review, Repo on a log10 scale to 10K.
  const rcx = 700, rcy = 196, rr = 92;
  const axes = [
    ["Commits", data.totals.commits],
    ["Issues", data.totals.issues],
    ["Pull requests", data.totals.prs],
    ["Reviews", data.totals.reviews],
    ["Repos", data.totals.repos],
  ];
  const ang = (i) => -Math.PI / 2 + (i * 2 * Math.PI) / axes.length;
  const pt = (i, v) => [rcx + Math.cos(ang(i)) * v, rcy + Math.sin(ang(i)) * v];
  let radar = "";
  for (let ring = 1; ring <= 4; ring++) {
    const rad = (ring / 4) * rr;
    radar += `<polygon points="${axes.map((_, i) => pt(i, rad).map(r1).join(",")).join(" ")}" fill="none" stroke="${t.line}" stroke-dasharray="3 3"/>`;
    radar += `<text x="${rcx + 3}" y="${r1(rcy - rad + 10)}" class="tiny">${["10", "100", "1K", "10K"][ring - 1]}</text>`;
  }
  axes.forEach((_, i) => {
    const [ex, ey] = pt(i, rr);
    radar += `<line x1="${rcx}" y1="${rcy}" x2="${r1(ex)}" y2="${r1(ey)}" stroke="${t.line}"/>`;
  });
  const val = (v) => (Math.min(4, Math.log10(Math.max(1, v) + 1)) / 4) * rr;
  const shape = axes.map(([, v], i) => pt(i, Math.max(6, val(v))).map(r1).join(",")).join(" ");
  radar += `<polygon class="radar" points="${shape}" fill="${t.glow}" stroke="${t.accent}" stroke-width="2" stroke-linejoin="round"/>`;
  axes.forEach(([n, v], i) => {
    const [lx, ly] = pt(i, rr + 22);
    const anchor = Math.abs(lx - rcx) < 10 ? "middle" : lx > rcx ? "start" : "end";
    radar += `<text x="${r1(lx)}" y="${r1(ly)}" class="lab" text-anchor="${anchor}">${n}</text>`;
    radar += `<text x="${r1(lx)}" y="${r1(ly + 14)}" class="tiny" text-anchor="${anchor}">${fmt(v)}</text>`;
    const [dx, dy] = pt(i, Math.max(6, val(v)));
    radar += `<circle cx="${r1(dx)}" cy="${r1(dy)}" r="3" fill="${t.accent}"/>`;
  });

  // Donut: languages by bytes across owned repos.
  const dcx = 120, dcy = 438, dr = 62, dw = 20;
  const total = data.languages.reduce((a, l) => a + l.size, 0) || 1;
  const top = data.languages.slice(0, 5);
  const otherSize = total - top.reduce((a, l) => a + l.size, 0);
  const parts = [...top, ...(otherSize > 0 ? [{ name: "Other", size: otherSize, color: t.muted }] : [])];
  const C = 2 * Math.PI * dr;
  let off = 0, donut = "";
  for (const p of parts) {
    const len = (p.size / total) * C;
    donut += `<circle cx="${dcx}" cy="${dcy}" r="${dr}" fill="none" stroke="${p.color}" stroke-width="${dw}" stroke-dasharray="${r1(Math.max(0, len - 1.5))} ${r1(C)}" stroke-dashoffset="${r1(-off)}" transform="rotate(-90 ${dcx} ${dcy})"/>`;
    off += len;
  }
  donut += `<text x="${dcx}" y="${dcy + 4}" class="lab" text-anchor="middle">${data.languages.length} langs</text>`;
  parts.forEach((p, i) => {
    const yy = 392 + i * 20;
    donut += `<rect x="212" y="${yy - 10}" width="11" height="11" rx="2.5" fill="${p.color}"/><text x="231" y="${yy}" class="lab">${esc(p.name)}</text><text x="352" y="${yy}" class="tiny" text-anchor="end">${r1((p.size / total) * 100)}%</text>`;
  });

  const first = data.days[0]?.date, lastD = data.days[data.days.length - 1]?.date;
  const s = streaks(data.days);
  const foot = [
    [fmt(data.totals.all), "contributions"],
    [fmt(data.stars), "stars"],
    [fmt(data.forks), "forks"],
    [fmt(data.contributedTo), "repos contributed to"],
    [String(s.current), "current streak"],
    [String(data.days.filter((d) => d.contributionCount).length), "active days"],
  ];
  let footer = "";
  foot.forEach(([n, l], i) => {
    const xx = 436 + (i % 3) * 140, yy = 418 + Math.floor(i / 3) * 74;
    footer += `<text x="${xx}" y="${yy}" class="big">${n}</text><text x="${xx}" y="${yy + 18}" class="k">${l}</text>`;
  });

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Contribution insights for ${esc(data.login)}">
<style>
.eyebrow{font:500 10px ${MONO};fill:${t.muted};letter-spacing:.16em}
.lab{font:500 12px ${SANS};fill:${t.fg}}
.k{font:400 12px ${SANS};fill:${t.muted}}
.big{font:600 30px ${SANS};fill:${t.fg};letter-spacing:-.02em}
.tiny{font:400 10px ${MONO};fill:${t.muted}}
.col{animation:rise .8s cubic-bezier(.16,1,.3,1) both}
@keyframes rise{from{opacity:0;transform:translateY(14px)}to{opacity:1;transform:none}}
.radar{transform-box:fill-box;transform-origin:center;animation:pop 1.1s cubic-bezier(.34,1.56,.64,1) .3s both}
@keyframes pop{from{transform:scale(.2);opacity:0}to{transform:scale(1);opacity:1}}
@media (prefers-reduced-motion: reduce){.col,.radar{animation:none}}
</style>
<rect width="${W}" height="${H}" rx="16" fill="${t.bg}"/>
<rect x=".5" y=".5" width="${W - 1}" height="${H - 1}" rx="15.5" fill="none" stroke="${t.line}"/>
<text x="36" y="44" class="eyebrow">THE YEAR IN 3D</text>
<text x="36" y="62" class="tiny">${first} → ${lastD}</text>
${cal}
<text x="${W - 36}" y="44" class="eyebrow" text-anchor="end">ACTIVITY MIX</text>
${radar}
<line x1="36" x2="${W - 36}" y1="352" y2="352" stroke="${t.line}"/>
<text x="36" y="380" class="eyebrow" opacity="0">.</text>
${donut}
<line x1="400" x2="400" y1="372" y2="${H - 32}" stroke="${t.line}"/>
${footer}
</svg>`;
}

// ---------------------------------------------------------------------------
// Case cards: the borderless "brief" from the Crown Fund form kit (cf-forms).
// Faint index, bold key, light body text, **highlighted** words, corner glow.
// ---------------------------------------------------------------------------
const CASE = {
  dark: { bg: "#0C0C0E", ink: "#9A9AA3", key: "#F5F5F7", label: "#7CDCE4", idx: "#4A4A52", hi: "#F5F5F7", chip: "rgba(255,255,255,0.05)", glow: "rgba(124,220,228,0.16)", spot: "rgba(255,255,255,0.05)", edge: "rgba(255,255,255,0.06)", shine: "rgba(124,220,228,0.55)" },
  light: { bg: "#FFFFFF", ink: "#6B6B73", key: "#111111", label: "#1F8F9E", idx: "#C8C8C8", hi: "#111111", chip: "rgba(10,10,12,0.045)", glow: "rgba(124,220,228,0.22)", spot: "rgba(64,139,177,0.05)", edge: "rgba(10,10,12,0.06)", shine: "rgba(31,143,158,0.45)" },
};

// Rough Inter advance widths so we can wrap without a font engine.
function textWidth(s, size) {
  let w = 0;
  for (const ch of s) w += /[il.,:;'|!]/.test(ch) ? 0.28 : /[mwMW@]/.test(ch) ? 0.86 : /[A-Z0-9&]/.test(ch) ? 0.66 : ch === " " ? 0.28 : 0.53;
  return w * size;
}

// "plain **bold** plain" -> lines of [{t, hi}] wrapped to maxW px
function wrapRich(src, size, maxW) {
  const words = [];
  src.split(/(\*\*[^*]+\*\*)/).forEach((part) => {
    const hi = part.startsWith("**");
    const body = part.replace(/\*\*/g, "");
    const lead = !hi && words.length && /^\S/.test(body); // punctuation glued to a highlight
    body.split(/\s+/).filter(Boolean).forEach((t, k) => words.push({ t, hi, glue: lead && k === 0 }));
  });
  const lines = [[]];
  let w = 0;
  for (const word of words) {
    const ww = textWidth(word.t + " ", size);
    if (w + ww > maxW && lines[lines.length - 1].length) (lines.push([]), (w = 0));
    lines[lines.length - 1].push(word);
    w += ww;
  }
  return lines;
}

function richLine(line, c) {
  return line
    .map((w, i) => `<tspan${w.hi ? ` fill="${c.hi}" font-weight="500"` : ""}>${esc(w.t)}${i < line.length - 1 && !line[i + 1].glue ? " " : ""}</tspan>`)
    .join("");
}

function caseShell(W, H, c, theme, inner, { glow = true } = {}) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
<defs>
<radialGradient id="cg" gradientUnits="userSpaceOnUse" cx="${W - 40}" cy="-60" r="360"><stop offset="0" stop-color="${c.glow}"/><stop offset="1" stop-color="${c.glow}" stop-opacity="0"/></radialGradient>
<linearGradient id="sh" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="${c.shine}" stop-opacity="0"/><stop offset=".5" stop-color="${c.shine}"/><stop offset="1" stop-color="${c.shine}" stop-opacity="0"/></linearGradient>
<clipPath id="cc"><rect width="${W}" height="${H}" rx="16"/></clipPath>
</defs>
<style>
.cl{font:600 11px ${SANS};letter-spacing:.1em;fill:${c.label}}
.ct{font:600 10.5px ${SANS};letter-spacing:.06em;fill:${c.label};opacity:.8}
.ci{font:600 11px ${SANS};fill:${c.idx};font-variant-numeric:tabular-nums}
.ck{font:600 12.5px ${SANS};fill:${c.key}}
.cv{font:400 13.5px ${SANS};fill:${c.ink}}
.cm{font:500 11px ${MONO};fill:${c.ink}}
.shine{animation:sweep 6s cubic-bezier(.45,0,.2,1) infinite}
@keyframes sweep{0%{transform:translateX(-${W}px)}60%,100%{transform:translateX(${W}px)}}
@media (prefers-reduced-motion: reduce){.shine{animation:none;opacity:0}}
</style>
<g clip-path="url(#cc)">
<rect width="${W}" height="${H}" fill="${c.bg}"/>
${glow ? `<rect width="${W}" height="${H}" fill="url(#cg)"/>` : ""}
<rect class="shine" x="0" y="0" width="${W}" height="1" fill="url(#sh)"/>
</g>
<rect x=".5" y=".5" width="${W - 1}" height="${H - 1}" rx="15.5" fill="none" stroke="${c.edge}"/>
${inner}
</svg>`;
}

// rows: [{key, value, tag?}]  -> one card
function caseCardSvg(theme, { label, tag, rows, keyW = 150, W = 880 }) {
  const c = CASE[theme];
  const padX = 28, idxW = 26, gap = 12, lh = 21.6;
  const vx = padX + idxW + gap + keyW + gap;
  const tagW = rows.some((r) => r.tag) ? 70 : 0;
  const vw = W - vx - padX - tagW;
  let y = 46, inner = `<text x="${padX}" y="34" class="cl">${esc(label.toUpperCase())}</text>`;
  if (tag) inner += `<text x="${W - padX}" y="34" class="ct" text-anchor="end">${esc(tag.toUpperCase())}</text>`;
  rows.forEach((r, i) => {
    const lines = wrapRich(r.value, 13.5, vw);
    const top = y + 9;
    inner += `<text x="${padX}" y="${top + 13}" class="ci">${String(i + 1).padStart(2, "0")}</text>`;
    inner += `<text x="${padX + idxW + gap}" y="${top + 13}" class="ck">${esc(r.key)}</text>`;
    lines.forEach((ln, li) => (inner += `<text x="${vx}" y="${top + 13 + li * lh}" class="cv">${richLine(ln, c)}</text>`));
    if (r.tag) {
      const tw = textWidth(r.tag, 11) + 16;
      inner += `<rect x="${W - padX - tw}" y="${top}" width="${tw}" height="19" rx="9.5" fill="${c.chip}"/><text x="${W - padX - tw / 2}" y="${top + 13}" class="cm" text-anchor="middle">${esc(r.tag)}</text>`;
    }
    y = top + 13 + (lines.length - 1) * lh + 9;
  });
  return caseShell(W, y + 18, c, theme, inner);
}

// One linked row tile (for README rows that must be clickable).
function caseRowSvg(theme, { idx, key, value, tag, W = 880 }) {
  const c = CASE[theme];
  const padX = 28, H = 58;
  const kx = padX + 38;
  const kw = 252;
  const tw = tag ? textWidth(tag, 11) + 16 : 0;
  const lines = wrapRich(value, 13.5, W - kx - kw - padX - tw - 20);
  const one = lines[0] || [];
  const clipped = lines.length > 1 ? [...one.slice(0, -1), { t: one[one.length - 1].t + "…", hi: false }] : one;
  let inner = `<text x="${padX}" y="${H / 2 + 4}" class="ci">${idx}</text>`;
  inner += `<text x="${kx}" y="${H / 2 + 5}" class="ck" style="font-size:14px">${esc(key)}</text>`;
  inner += `<text x="${kx + kw}" y="${H / 2 + 5}" class="cv">${richLine(clipped, c)}</text>`;
  if (tag) inner += `<rect x="${W - padX - tw}" y="${H / 2 - 10}" width="${tw}" height="20" rx="10" fill="${c.chip}"/><text x="${W - padX - tw / 2}" y="${H / 2 + 4}" class="cm" text-anchor="middle">${esc(tag)}</text>`;
  inner += `<text x="${W - padX - tw - 14}" y="${H / 2 + 5}" class="ck" text-anchor="end" style="fill:${c.idx}">↗</text>`;
  return caseShell(W, H, c, theme, inner, { glow: false });
}

const CONTENT = {
  thesis: {
    label: "What I do",
    tag: "Since 2012",
    rows: [
      { key: "Architecture", value: "Service boundaries, data models and **failure modes** designed before the first line ships." },
      { key: "SDKs & tooling", value: "Idiomatic clients in **Swift**, **Ruby** and **TypeScript**, so a platform feels native in every stack." },
      { key: "Performance", value: "Profiling, **microservice orchestration** and deployments that hold up when traffic compounds." },
      { key: "Distributed systems", value: "Backend APIs and **cloud-native pipelines** that stay fast and boring under load." },
    ],
  },
  work: [
    { name: "agentn-unified-agents", tag: "Python", value: "One **manager for local AI coding agents**, one-line install." },
    { name: "inspect_ai", tag: "Merged", value: "Docs fix to the **UK AI Security Institute's** eval framework." },
  ],
  stack: {
    label: "Stack",
    tag: "Tools of the trade",
    rows: [
      { key: "Languages", value: "**TypeScript** · JavaScript · **Swift** · **Ruby** · Python · Java · C++ · C" },
      { key: "Backend", value: "**Node.js** · Spring Boot · Express · **Rails** · Django" },
      { key: "Frontend & mobile", value: "**React** · React Native · Angular · **SwiftUI** · Tailwind CSS" },
      { key: "Data", value: "**PostgreSQL** · MySQL · MongoDB · **SQLite** · Redis · **Supabase**" },
      { key: "Infrastructure", value: "**Docker** · **GitHub Actions** · Linux · Git" },
    ],
  },
};

// ---------------------------------------------------------------------------
// Banner: agentn.co hero language (pill ticker, serif line, wordmark, rule)
// ---------------------------------------------------------------------------
function bannerSvg(data, theme) {
  const t = THEMES[theme];
  const W = 880, H = 300;
  const since = new Date(data.createdAt).getUTCFullYear();
  const ticker = ["n = distributed systems", "n = client SDKs", "n = developer tooling", "n = cloud pipelines"];
  const tick = ticker
    .map((s, i) => `<text x="${W / 2 - 22}" y="47" class="pill tk" style="animation-delay:${i * 3}s">${esc(s)}</text>`)
    .join("");
  const [first, ...rest] = data.name.split(" ");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(data.name)}: senior software engineer and architect">
<defs>
<radialGradient id="g" cx="50%" cy="46%" r="60%"><stop offset="0" stop-color="${t.glow}"/><stop offset="1" stop-color="${t.bg}" stop-opacity="0"/></radialGradient>
<pattern id="grid" width="22" height="22" patternUnits="userSpaceOnUse"><path d="M22 0H0V22" fill="none" stroke="${t.line}" stroke-width=".6"/></pattern>
<linearGradient id="fade" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".9"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>
<mask id="m"><rect width="${W}" height="${H}" fill="url(#fade)"/></mask>
</defs>
<style>
.pill{font:400 11.5px ${MONO};fill:${t.muted}}
.tk{fill:${t.fg};opacity:0;animation:tk 12s infinite}
@keyframes tk{0%{opacity:0}3%,22%{opacity:1}25%,100%{opacity:0}}
.lead{font:italic 400 21px ${SERIF};fill:${t.muted}}
.word{font:600 64px ${SANS};fill:${t.fg};letter-spacing:-.045em}
.wi{font:italic 400 66px ${SERIF};fill:${t.fg}}
.rule{font:500 10px ${MONO};fill:${t.muted};letter-spacing:.16em}
.dot{animation:pulse 2s ease-in-out infinite}@keyframes pulse{0%,100%{opacity:1}50%{opacity:.3}}
.up{animation:up 1s cubic-bezier(.16,1,.3,1) both}.d1{animation-delay:.12s}.d2{animation-delay:.24s}
@keyframes up{from{opacity:0;transform:translateY(10px)}to{opacity:1;transform:none}}
@media (prefers-reduced-motion: reduce){.tk,.dot,.up{animation:none}.tk{opacity:0}.tk:first-of-type{opacity:1}}
</style>
<rect width="${W}" height="${H}" rx="16" fill="${t.bg}"/>
<rect width="${W}" height="${H}" rx="16" fill="url(#grid)" mask="url(#m)"/>
<rect width="${W}" height="${H}" rx="16" fill="url(#g)"/>
<rect x=".5" y=".5" width="${W - 1}" height="${H - 1}" rx="15.5" fill="none" stroke="${t.line}"/>
<g class="up">
<rect x="${W / 2 - 170}" y="28" width="340" height="28" rx="14" fill="${t.card}" stroke="${t.line}"/>
<circle class="dot" cx="${W / 2 - 152}" cy="42" r="3" fill="${t.accent}"/>
<text x="${W / 2 - 142}" y="47" class="pill">f(engineer)</text>
<text x="${W / 2 - 40}" y="47" class="pill" opacity=".35">·</text>
${tick}
</g>
<text x="${W / 2}" y="112" class="lead up d1" text-anchor="middle">Resilient systems. Shipped since ${since}.</text>
<text x="${W / 2}" y="184" text-anchor="middle" class="up d1"><tspan class="word">${esc(first)}</tspan><tspan class="wi" dx="14">${esc(rest.join(" "))}</tspan></text>
<text x="${W / 2}" y="222" class="pill up d2" text-anchor="middle">SENIOR SOFTWARE ENGINEER · ARCHITECT · OPEN-SOURCE SYSTEM BUILDER</text>
<line x1="48" x2="${W - 48}" y1="252" y2="252" stroke="${t.line}"/>
<text x="48" y="276" class="rule">@${esc(data.login.toUpperCase())}</text>
<text x="${W - 48}" y="276" class="rule" text-anchor="end">READ THE PROFILE ↓</text>
</svg>`;
}

// ---------------------------------------------------------------------------
async function main() {
  const data = await fetchData();
  mkdirSync(OUT, { recursive: true });
  for (const theme of ["dark", "light"]) {
    writeFileSync(join(OUT, `banner-${theme}.svg`), bannerSvg(data, theme));
    writeFileSync(join(OUT, `snake-${theme}.svg`), snakeSvg(data, theme));
    writeFileSync(join(OUT, `overview-${theme}.svg`), overviewSvg(data, theme));
    writeFileSync(join(OUT, `insights-${theme}.svg`), insightsSvg(data, theme));
    writeFileSync(join(OUT, `thesis-${theme}.svg`), caseCardSvg(theme, CONTENT.thesis));
    writeFileSync(join(OUT, `stack-${theme}.svg`), caseCardSvg(theme, CONTENT.stack));
    CONTENT.work.forEach((w, i) =>
      writeFileSync(join(OUT, `work-${i + 1}-${theme}.svg`), caseRowSvg(theme, { idx: String(i + 1).padStart(2, "0"), key: w.name, value: w.value, tag: w.tag })),
    );
  }
  writeFileSync(join(OUT, "data.json"), JSON.stringify({ ...data, days: undefined, generatedAt: new Date().toISOString() }, null, 2));
  console.log(`assets written for ${data.login}: ${data.totals.all} contributions, ${data.repoCount} repos`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
