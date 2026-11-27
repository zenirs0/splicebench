import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { unzipSync, strFromU8 } from "fflate";
import { createApp } from "../dist/app.js";
import { migrate, postgres } from "../dist/db.js";
import { seed, markdown } from "../dist/content.js";
import { gate } from "../dist/security.js";

let origin, server, db, close;
let messages = [];
const testEmail = "editor@example.test";
const password = "correct camera shutter 946";

function browser() {
  const cookies = new Map();
  async function request(path, options = {}) {
    const headers = {
      cookie: [...cookies].map(([k, v]) => k + "=" + v).join("; "),
      ...options.headers,
    };
    const response = await fetch(origin + path, {
      redirect: "manual",
      ...options,
      headers,
    });
    for (const value of response.headers.getSetCookie()) {
      const [name, content] = value.split(";")[0].split("=");
      if (content) cookies.set(name, content);
      else cookies.delete(name);
    }
    return response;
  }
  return {
    request,
    cookies,
    post(path, fields, options = {}) {
      return request(path, {
        method: "POST",
        headers: { Origin: origin, ...options.headers },
        body: new URLSearchParams({
          _csrf: cookies.get("spb_csrf") ?? "",
          ...fields,
        }),
      });
    },
  };
}

before(async () => {
  if (process.env.TEST_DATABASE_URL)
    ({ db, close } = postgres(process.env.TEST_DATABASE_URL));
  else {
    const pglite = new PGlite();
    db = pglite;
    close = () => pglite.close();
  }
  await migrate(db);
  await seed(db);
  await seed(db);
  const { once } = await import("node:events");
  // Bind the port first so the same origin can be used by CSRF and verification URLs.
  const { createServer } = await import("node:http");
  server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  origin = "http://127.0.0.1:" + server.address().port;
  const app = await createApp(db, {
    origin,
    secret: "test secret generated separately from all real deploys",
    secure: false,
    bcryptCost: 4,
    async sendVerification(email, url) {
      messages.push({ email, url });
    },
  });
  server.on("request", app);
});
after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  if (close) await close();
});

test("public library search, sanitized Markdown, and installable ZIP", async () => {
  const b = browser();
  const homepage = await b.request("/");
  assert.equal(homepage.status, 200);
  assert.match(await homepage.text(), /Splicebench/);
  const search = await b.request("/prompts?q=Match+Cut&category=Editing");
  const html = await search.text();
  assert.match(html, /Match Cut by Shape/);
  assert.doesNotMatch(html, /Vertical Blocking Drill/);
  const entry = await b.request("/prompts/match-cut-by-shape");
  assert.match(await entry.text(), /<h2>Deliverables<\/h2>/);
  assert.doesNotMatch(
    markdown(
      '<script>alert(1)</script><a href="javascript:alert(1)" onclick="evil()">x</a>',
    ),
    /script|onclick/,
  );
  const zip = await b.request("/skills/shot-continuity-check/download");
  assert.equal(zip.status, 200);
  const files = unzipSync(new Uint8Array(await zip.arrayBuffer()));
  assert.deepEqual(Object.keys(files).sort(), [
    "LICENSE",
    "README.md",
    "SKILL.md",
    "manifest.json",
  ]);
  assert.equal(
    JSON.parse(strFromU8(files["manifest.json"])).entrypoint,
    "SKILL.md",
  );
  assert.match(strFromU8(files["SKILL.md"]), /Practice input/);
  assert.equal((await b.request("/prompts/absent")).status, 404);
});

test("signup, verification, profile, academy and CMS authorization", async () => {
  const b = browser();
  await b.request("/signup");
  assert.equal(
    (await b.post("/signup", { email: testEmail, password, _csrf: "forged" }))
      .status,
    403,
  );
  assert.equal(
    (
      await b.post(
        "/signup",
        { email: testEmail, password },
        { headers: { Origin: "https://elsewhere.example" } },
      )
    ).status,
    403,
  );
  assert.equal(
    (await b.post("/signup", { email: testEmail, password })).status,
    202,
  );
  assert.equal(
    (await b.post("/signup", { email: testEmail.toUpperCase(), password }))
      .status,
    202,
  );
  assert.equal(messages.length, 1);
  const row = (
    await db.query(
      "SELECT password_hash, verification_hash FROM users WHERE email=$1",
      [testEmail],
    )
  ).rows[0];
  assert.match(row.password_hash, /^\$2[aby]\$/);
  assert.equal(
    (await b.post("/login", { email: testEmail, password })).status,
    401,
  );
  const url = new URL(messages[0].url);
  const token = url.searchParams.get("token");
  assert.notEqual(row.verification_hash, token);
  assert.equal((await b.request(url.pathname + url.search)).status, 200);
  assert.equal(
    (await b.post("/login", { email: testEmail, password })).status,
    401,
  );
  assert.equal((await b.post("/verify", { token })).status, 200);
  assert.equal((await b.post("/verify", { token })).status, 400);
  const oldCsrf = b.cookies.get("spb_csrf");
  const login = await b.post("/login", { email: testEmail, password });
  assert.equal(login.status, 303);
  assert.match(
    login.headers.getSetCookie().join(" "),
    /HttpOnly.*SameSite=Lax/i,
  );
  await b.request("/onboarding");
  assert.notEqual(b.cookies.get("spb_csrf"), oldCsrf);
  const answers = [
    "Short films",
    "Just starting",
    "Vertical shorts",
    "Planning shots",
  ];
  for (let i = 0; i < answers.length; i++) {
    assert.equal(
      (await b.post("/onboarding", { answer: answers[i], step: String(i + 1) }))
        .status,
      303,
    );
  }
  const profile = await (await b.request("/onboarding")).text();
  assert.match(profile, /Your studio profile/);
  for (const answer of answers) assert.ok(profile.includes(answer));
  const guide = "/academy/shot-continuity-check";
  await b.post(guide, { step: "4" });
  const progress = async (text) =>
    assert.match(await (await b.request(guide)).text(), text);
  await progress(/0 of 4/);
  for (let step = 1; step <= 4; step++)
    assert.equal((await b.post(guide, { step: String(step) })).status, 303);
  await b.post(guide, { step: "4" });
  await progress(/4 of 4/);
  assert.equal((await b.request("/admin")).status, 403);
  const fields = {
    slug: "integration-draft",
    title: "Integration Draft",
    summary: "Draft made during the test.",
    body: "## Test",
    category: "Direction",
  };
  assert.equal((await b.post("/admin/prompts/new", fields)).status, 403);
  await db.query("UPDATE users SET role='admin' WHERE email=$1", [testEmail]);
  assert.equal((await b.request("/admin")).status, 200);
  assert.equal((await b.request("/admin/prompts/new")).status, 200);
  assert.equal((await b.post("/admin/prompts/new", fields)).status, 303);
  assert.equal((await b.post("/admin/prompts/new", fields)).status, 409);
  assert.equal(
    (
      await b.post("/admin/prompts/integration-draft", {
        ...fields,
        title: "Revised Draft",
      })
    ).status,
    303,
  );
  assert.match(
    await (await b.request("/prompts/integration-draft")).text(),
    /Revised Draft/,
  );
  assert.equal(
    (await b.post("/admin/skills/new", { ...fields, slug: "new-workflow" }))
      .status,
    303,
  );
  assert.equal((await b.request("/skills/new-workflow/download")).status, 200);
  assert.equal((await b.post("/logout", {})).status, 303);
  assert.equal((await b.request("/onboarding")).status, 303);
});

test("rate limits concurrent requests and resets after expiry", async () => {
  const outcomes = await Promise.all(
    Array.from({ length: 6 }, () => gate(db, "test-window", 3, 60)),
  );
  assert.equal(outcomes.filter(Boolean).length, 3);
  await db.query("UPDATE rate_windows SET expires_at=now() WHERE key=$1", [
    "test-window",
  ]);
  assert.equal(await gate(db, "test-window", 3, 60), true);
  const b = browser();
  await b.request("/login");
  // The first two login attempts above share the same IP bucket and use valid CSRF.
  for (let i = 0; i < 18; i++) {
    const response = await b.post("/login", {
      email: "unknown@example.test",
      password,
    });
    if (response.status === 429) return;
    assert.equal(response.status, 401);
  }
  assert.equal(
    (await b.post("/login", { email: "unknown@example.test", password }))
      .status,
    429,
  );
});
