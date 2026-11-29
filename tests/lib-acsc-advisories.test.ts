import assert from "node:assert/strict";
import { mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";

const mod: typeof import("../src/lib/acsc/advisories") = await import(
  new URL("../src/lib/acsc/advisories.ts", import.meta.url).href
);

let dataDir = "";
const prevEnv = process.env.ACSC_DATA_DIR;

before(async () => {
  dataDir = await mkdtemp(path.join(tmpdir(), "acsc-advisories-test-"));
  process.env.ACSC_DATA_DIR = dataDir;
  mod.resetAdvisoryCache();
});

after(async () => {
  if (prevEnv === undefined) delete process.env.ACSC_DATA_DIR;
  else process.env.ACSC_DATA_DIR = prevEnv;
  mod.resetAdvisoryCache();
  await rm(dataDir, { recursive: true, force: true });
});

test("safeAdvisoryHref only accepts https cyber.gov.au URLs without credentials", () => {
  assert.equal(mod.safeAdvisoryHref("https://www.cyber.gov.au/about-us/view-all-content/alerts-and-advisories/test"), "https://www.cyber.gov.au/about-us/view-all-content/alerts-and-advisories/test");
  assert.equal(mod.safeAdvisoryHref("https://cyber.gov.au/alerts"), "https://cyber.gov.au/alerts");
  assert.equal(mod.safeAdvisoryHref("http://www.cyber.gov.au/alerts"), null);
  assert.equal(mod.safeAdvisoryHref("https://user:pass@www.cyber.gov.au/alerts"), null);
  assert.equal(mod.safeAdvisoryHref("https://evil-cyber.gov.au/alerts"), null);
  assert.equal(mod.safeAdvisoryHref("javascript:alert(1)"), null);
  assert.equal(mod.safeAdvisoryHref(null), null);
});

test("getLatestAdvisories normalizes, sorts newest first, filters bad hrefs, and caches by mtime", async () => {
  assert.equal(await mod.getLatestAdvisories(5), null);

  const filePath = path.join(dataDir, "advisories.json");
  await writeFile(
    filePath,
    JSON.stringify({
      sourceUrl: "https://www.cyber.gov.au/alerts-and-advisories",
      fetchedAt: "2026-05-08T00:00:00.000Z",
      advisories: [
        {
          title: "Legacy display date alert",
          summary: "Older summary",
          href: "https://evil.example.com/phish",
          date: "07 May 2026",
          type: "Alert",
          severity: "Critical",
          audiences: ["Organisations", 42],
        },
        {
          title: "Newer ISO advisory",
          summary: "Newer summary",
          href: "https://www.cyber.gov.au/alerts-and-advisories/newer",
          published: "2026-05-10",
          date: "10 May 2026",
          type: "Advisory",
          severity: "InvalidSeverity",
          audiences: ["Small business"],
        },
        {
          title: "   ",
          summary: "Should be dropped because title is blank",
        },
      ],
    }),
  );

  const [first, concurrent] = await Promise.all([mod.getLatestAdvisories(10), mod.getLatestAdvisories(10)]);
  assert.ok(first);
  assert.ok(concurrent);
  assert.equal(first.total, 2);
  assert.equal(first.advisories[0].title, "Newer ISO advisory");
  assert.equal(first.advisories[0].severity, null);
  assert.equal(first.advisories[1].title, "Legacy display date alert");
  assert.equal(first.advisories[1].published, "2026-05-07");
  assert.equal(first.advisories[1].href, mod.ACSC_ADVISORIES_URL);
  assert.deepEqual(first.advisories[1].audiences, ["Organisations"]);

  const limited = await mod.getLatestAdvisories(1);
  assert.equal(limited?.advisories.length, 1);
  assert.equal(limited?.total, 2);

  await writeFile(
    filePath,
    JSON.stringify({
      sourceUrl: "https://www.cyber.gov.au/alerts-and-advisories",
      fetchedAt: "2026-05-12T00:00:00.000Z",
      advisories: [{ title: "Updated advisory", summary: "", href: "https://www.cyber.gov.au/a", published: "2026-05-12", date: "12 May 2026", type: "Advisory", severity: "High", audiences: [] }],
    }),
  );
  const future = new Date(Date.now() + 60_000);
  await utimes(filePath, future, future);

  const reloaded = await mod.getLatestAdvisories(5);
  assert.equal(reloaded?.total, 1);
  assert.equal(reloaded?.advisories[0].title, "Updated advisory");
});
