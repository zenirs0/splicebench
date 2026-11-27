import express, {
  type Request,
  type Response,
  type NextFunction,
} from "express";
import helmet from "helmet";
import bcrypt from "bcryptjs";
import { type Database } from "./db.js";
import {
  bundle,
  categories,
  getEntry,
  markdown,
  type Collection,
  type Entry,
} from "./content.js";
import {
  cookie,
  cookies,
  digest,
  emailAddress,
  equal,
  gate,
  makeCsrf,
  random,
  validCsrf,
  validPassword,
} from "./security.js";

type User = {
  id: string;
  email: string;
  role: string;
  onboarding: Record<string, string>;
  onboarding_step: number;
};
type Settings = {
  origin: string;
  secure: boolean;
  secret: string;
  trustProxy?: string | false;
  bcryptCost?: number;
  sendVerification(email: string, link: string): Promise<void>;
};
const tokenPattern = /^[A-Za-z0-9_-]{43}$/;
const slugPattern = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const week = 7 * 86400 * 1000;
const questions = [
  {
    key: "goal",
    label: "What are you making?",
    values: [
      "Short films",
      "Explainers",
      "Product videos",
      "Visual experiments",
    ],
  },
  {
    key: "experience",
    label: "How much experience do you have?",
    values: ["Just starting", "Some projects finished", "Experienced producer"],
  },
  {
    key: "format",
    label: "Which format do you want to practice?",
    values: ["Vertical shorts", "Horizontal video", "Both formats"],
  },
  {
    key: "focus",
    label: "Where would you like help first?",
    values: [
      "Planning shots",
      "Shaping a story",
      "Editing footage",
      "Working with sound",
    ],
  },
];
const guide = [
  {
    title: "Download and inspect",
    description:
      "Download the skill ZIP. Extract it into a new folder and open README.md and manifest.json.",
  },
  {
    title: "Read the skill",
    description:
      "Open SKILL.md. Review the inputs, constraints, and what the skill produces.",
  },
  {
    title: "Load it into your assistant",
    description:
      "Attach SKILL.md to a new conversation or use your client’s documented skill install workflow.",
  },
  {
    title: "Run a practice example",
    description:
      "Try the practice input in SKILL.md. Check the result against the review checklist in the skill.",
  },
];
const field = (req: Request, key: string) =>
  typeof req.body?.[key] === "string" ? (req.body[key] as string) : "";
const userOf = (res: Response) => res.locals.user as User | null;
function collectionOf(value: unknown): Collection | null {
  return value === "prompts" || value === "skills" ? value : null;
}
function render(
  res: Response,
  page: string,
  title: string,
  data: Record<string, unknown> = {},
  status = 200,
) {
  res
    .status(status)
    .render("layout", { page, title, message: "", error: "", ...data });
}
function needUser(_req: Request, res: Response, next: NextFunction) {
  if (!userOf(res)) return res.redirect(303, "/login");
  next();
}
function needAdmin(_req: Request, res: Response, next: NextFunction) {
  if (userOf(res)?.role !== "admin")
    return render(
      res,
      "message",
      "Access restricted",
      { error: "An administrator account is required." },
      403,
    );
  next();
}

export async function createApp(db: Database, settings: Settings) {
  const app = express();
  const names = cookies(settings.secure);
  const cost = settings.bcryptCost ?? 12;
  const dummy = await bcrypt.hash(random(), cost);
  app.disable("x-powered-by");
  if (settings.trustProxy) app.set("trust proxy", settings.trustProxy);
  app.set("view engine", "ejs");
  app.use(
    helmet({
      referrerPolicy: { policy: "no-referrer" },
      strictTransportSecurity: settings.secure ? undefined : false,
      contentSecurityPolicy: {
        directives: { upgradeInsecureRequests: settings.secure ? [] : null },
      },
    }),
  );
  app.use(express.static("public", { index: false, maxAge: "1h" }));
  app.get("/health", async (_req, res) => {
    await db.query("SELECT 1");
    res.json({ ok: true });
  });
  app.use(
    express.urlencoded({ extended: false, limit: "64kb", parameterLimit: 20 }),
  );
  app.use(async (req, res, next) => {
    res.set("Cache-Control", "no-store");
    res.locals.user = null;
    let csrf = cookie(req, names.csrf);
    if (req.method === "POST") {
      const origin = req.get("Origin");
      if (
        (origin && origin !== settings.origin) ||
        req.get("Sec-Fetch-Site") === "cross-site" ||
        !validCsrf(csrf, settings.secret) ||
        !equal(csrf, field(req, "_csrf"))
      ) {
        return render(
          res,
          "message",
          "Form expired",
          { error: "Return to the form and try again." },
          403,
        );
      }
    } else if (!validCsrf(csrf, settings.secret)) {
      csrf = makeCsrf(settings.secret);
      res.cookie(names.csrf, csrf, { ...names.options, maxAge: week });
    }
    res.locals.csrf = csrf;
    const token = cookie(req, names.session);
    if (tokenPattern.test(token)) {
      res.locals.user =
        (
          await db.query<User>(
            `SELECT u.id,u.email,u.role,u.onboarding,u.onboarding_step FROM sessions s
       JOIN users u ON u.id=s.user_id WHERE s.token_hash=$1 AND s.expires_at>now() AND u.verified_at IS NOT NULL`,
            [digest(token)],
          )
        ).rows[0] ?? null;
    }
    next();
  });
  function rate(action: string, limit: number, seconds: number) {
    return async (req: Request, res: Response, next: NextFunction) => {
      const key = digest(
        action + "|" + (req.ip ?? req.socket.remoteAddress ?? "unknown"),
      );
      if (!(await gate(db, key, limit, seconds))) {
        res.set("Retry-After", String(seconds));
        return render(
          res,
          "message",
          "Try again later",
          { error: "Too many requests. Wait a few minutes and retry." },
          429,
        );
      }
      next();
    };
  }
  async function send(email: string, token: string) {
    const url = new URL("/verify", settings.origin);
    url.searchParams.set("token", token);
    try {
      await settings.sendVerification(email, url.href);
    } catch {
      console.error("Verification email delivery failed");
    }
  }
  async function credentials(email: string, password: string) {
    const row = email
      ? (
          await db.query<{
            id: string;
            password_hash: string;
            verified_at: Date | null;
          }>("SELECT id,password_hash,verified_at FROM users WHERE email=$1", [
            email,
          ])
        ).rows[0]
      : undefined;
    const good = await bcrypt.compare(
      validPassword(password) ? password : "invalid-password",
      row?.password_hash ?? dummy,
    );
    return validPassword(password) && good ? row : undefined;
  }

  app.get("/", async (_req, res) => {
    const featured = (
      await db.query<Entry>(
        "SELECT slug,title,category,summary FROM prompts ORDER BY slug LIMIT 3",
      )
    ).rows;
    render(res, "home", "A field guide for AI video", { featured });
  });
  app.get("/signup", (_req, res) =>
    render(res, "auth", "Create an account", { mode: "signup" }),
  );
  app.get("/login", (_req, res) =>
    render(res, "auth", "Sign in", { mode: "login" }),
  );
  app.get("/resend", (_req, res) =>
    render(res, "auth", "Send a new verification link", { mode: "resend" }),
  );
  app.post("/signup", rate("signup", 8, 900), async (req, res) => {
    const email = emailAddress(field(req, "email")),
      password = field(req, "password");
    if (!email || !validPassword(password))
      return render(
        res,
        "auth",
        "Create an account",
        {
          mode: "signup",
          email,
          error:
            "Enter a valid email and a password with at least 12 characters and at most 72 UTF-8 bytes.",
        },
        400,
      );
    const token = random();
    const inserted = await db.query(
      `INSERT INTO users (email,password_hash,verification_hash,verification_expires)
   VALUES($1,$2,$3,now()+interval '24 hours') ON CONFLICT(email) DO NOTHING RETURNING id`,
      [email, await bcrypt.hash(password, cost), digest(token)],
    );
    if (inserted.rows.length) await send(email, token);
    render(
      res,
      "message",
      "Check your inbox",
      {
        message:
          "If the address can receive a new verification link, it will arrive by email. You can request another link from the sign-in page.",
      },
      202,
    );
  });
  app.post("/resend", rate("resend", 6, 900), async (req, res) => {
    const email = emailAddress(field(req, "email"));
    const row = await credentials(email, field(req, "password"));
    if (row && !row.verified_at) {
      const token = random();
      const updated = await db.query(
        `UPDATE users SET verification_hash=$2,verification_expires=now()+interval '24 hours'
    WHERE id=$1 AND verified_at IS NULL AND (verification_expires IS NULL OR verification_expires < now()+interval '23 hours 59 minutes')
    RETURNING id`,
        [row.id, digest(token)],
      );
      if (updated.rows.length) await send(email, token);
    }
    render(
      res,
      "message",
      "Check your inbox",
      {
        message:
          "If the account is waiting for verification, look for a recent link. New messages can be requested once a minute.",
      },
      202,
    );
  });
  app.get("/verify", rate("verify-link", 30, 900), (req, res) => {
    const token = typeof req.query.token === "string" ? req.query.token : "";
    if (!tokenPattern.test(token))
      return render(
        res,
        "message",
        "Link unavailable",
        { error: "Request a new verification link from the sign-in page." },
        400,
      );
    render(res, "verify", "Verify your email", { token });
  });
  app.post("/verify", rate("verify", 20, 900), async (req, res) => {
    const token = field(req, "token");
    const verified =
      tokenPattern.test(token) &&
      (
        await db.query(
          `UPDATE users SET verified_at=now(),verification_hash=NULL,verification_expires=NULL
    WHERE verification_hash=$1 AND verification_expires>now() AND verified_at IS NULL RETURNING id`,
          [digest(token)],
        )
      ).rows.length;
    if (!verified)
      return render(
        res,
        "message",
        "Link unavailable",
        {
          error:
            "This link has expired or was already used. Sign in or request a new link.",
        },
        400,
      );
    render(res, "message", "Email verified", {
      message: "Sign in to set up your profile.",
      login: true,
    });
  });
  app.post("/login", rate("login", 20, 900), async (req, res) => {
    const email = emailAddress(field(req, "email"));
    const row = await credentials(email, field(req, "password"));
    if (!row || !row.verified_at)
      return render(
        res,
        "auth",
        "Sign in",
        {
          mode: "login",
          email,
          error:
            "Sign-in failed. Check your credentials and verify your email.",
        },
        401,
      );
    const old = cookie(req, names.session);
    if (tokenPattern.test(old))
      await db.query("DELETE FROM sessions WHERE token_hash=$1", [digest(old)]);
    const token = random();
    await db.query(
      "INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,now()+interval '7 days')",
      [digest(token), row.id],
    );
    res.cookie(names.session, token, { ...names.options, maxAge: week });
    res.clearCookie(names.csrf, names.options);
    res.redirect(303, "/onboarding");
  });
  app.post("/logout", async (req, res) => {
    const token = cookie(req, names.session);
    if (tokenPattern.test(token))
      await db.query("DELETE FROM sessions WHERE token_hash=$1", [
        digest(token),
      ]);
    res.clearCookie(names.session, names.options);
    res.clearCookie(names.csrf, names.options);
    res.redirect(303, "/");
  });

  app.get("/onboarding", needUser, (_req, res) => {
    const user = userOf(res)!;
    render(res, "onboarding", "Set up your studio", {
      questions,
      step: user.onboarding_step,
      profile: user.onboarding,
    });
  });
  app.post("/onboarding", needUser, async (req, res) => {
    const user = userOf(res)!,
      step = user.onboarding_step;
    const question = questions[step - 1],
      answer = field(req, "answer");
    if (!question) return res.redirect(303, "/onboarding");
    if (!question.values.includes(answer))
      return render(
        res,
        "onboarding",
        "Set up your studio",
        {
          questions,
          step,
          profile: user.onboarding,
          error: "Select an answer to continue.",
        },
        400,
      );
    if (field(req, "step") !== String(step))
      return res.redirect(303, "/onboarding");
    await db.query(
      "UPDATE users SET onboarding=onboarding || $3::jsonb,onboarding_step=$2+1 WHERE id=$1 AND onboarding_step=$2",
      [user.id, step, JSON.stringify({ [question.key]: answer })],
    );
    res.redirect(303, "/onboarding");
  });

  app.get("/prompts", async (req, res) => {
    const q =
      typeof req.query.q === "string" ? req.query.q.trim().slice(0, 120) : "";
    const picked = categories.find((c) => c === req.query.category) ?? "";
    const entries = (
      await db.query<Entry>(
        `SELECT slug,title,category,summary FROM prompts
    WHERE ($1='' OR category=$1) AND ($2='' OR strpos(lower(title||' '||summary||' '||body),lower($2))>0)
    ORDER BY title`,
        [picked, q],
      )
    ).rows;
    render(res, "library", "Prompt library", {
      collection: "prompts",
      entries,
      categories,
      picked,
      q,
    });
  });
  app.get("/skills", async (_req, res) =>
    render(res, "library", "Workflow skills", {
      collection: "skills",
      entries: (
        await db.query<Entry>(
          "SELECT slug,title,category,summary FROM skills ORDER BY title",
        )
      ).rows,
    }),
  );
  app.get("/skills/:slug/download", async (req, res) => {
    const entry = await getEntry(db, "skills", String(req.params.slug));
    if (!entry) return render(res, "message", "Skill unavailable", {}, 404);
    res
      .attachment(entry.slug + ".zip")
      .type("application/zip")
      .send(bundle(entry));
  });
  for (const collection of ["prompts", "skills"] as const) {
    app.get("/" + collection + "/:slug", async (req, res) => {
      const entry = await getEntry(db, collection, String(req.params.slug));
      if (!entry) return render(res, "message", "Entry unavailable", {}, 404);
      render(res, "entry", entry.title, {
        collection,
        entry,
        html: markdown(entry.body),
      });
    });
  }

  app.get("/academy", async (_req, res) =>
    render(res, "academy", "Setup academy", {
      entries: (
        await db.query<Entry>(
          "SELECT slug,title,category,summary FROM skills ORDER BY title",
        )
      ).rows,
    }),
  );
  app.get("/academy/:slug", async (req, res) => {
    const entry = await getEntry(db, "skills", String(req.params.slug));
    if (!entry) return render(res, "message", "Guide unavailable", {}, 404);
    const user = userOf(res);
    const completed = user
      ? (
          await db.query<{ step: number }>(
            "SELECT step FROM academy_progress WHERE user_id=$1 AND skill_slug=$2 ORDER BY step",
            [user.id, entry.slug],
          )
        ).rows.length
      : 0;
    render(res, "guide", "Install " + entry.title, { entry, guide, completed });
  });
  app.post("/academy/:slug", needUser, async (req, res) => {
    const entry = await getEntry(db, "skills", String(req.params.slug));
    const step = Number(field(req, "step"));
    if (!entry || !Number.isInteger(step) || step < 1 || step > guide.length)
      return render(res, "message", "Step unavailable", {}, 400);
    await db.query(
      `INSERT INTO academy_progress(user_id,skill_slug,step)
   SELECT $1,$2,$3 WHERE $3=1 OR EXISTS(SELECT 1 FROM academy_progress WHERE user_id=$1 AND skill_slug=$2 AND step=$3-1) ON CONFLICT DO NOTHING`,
      [userOf(res)!.id, entry.slug, step],
    );
    res.redirect(303, "/academy/" + entry.slug);
  });

  app.get("/admin", needAdmin, async (_req, res) => {
    const groups = await Promise.all(
      (["prompts", "skills"] as const).map(async (collection) => ({
        collection,
        entries: (
          await db.query<Entry>(
            `SELECT slug,title FROM ${collection} ORDER BY title`,
          )
        ).rows,
      })),
    );
    render(res, "admin", "Manage the library", { groups });
  });
  app.get("/admin/:collection/:slug", needAdmin, async (req, res) => {
    const collection = collectionOf(req.params.collection);
    const creating = String(req.params.slug) === "new";
    const entry =
      collection &&
      (creating
        ? {
            slug: "",
            title: "",
            category: categories[0],
            summary: "",
            body: "",
          }
        : await getEntry(db, collection, String(req.params.slug)));
    if (!entry) return render(res, "message", "Entry unavailable", {}, 404);
    render(res, "edit", creating ? "Add entry" : "Edit entry", {
      collection,
      entry,
      categories,
      creating,
    });
  });
  app.post("/admin/:collection/:slug", needAdmin, async (req, res) => {
    const collection = collectionOf(req.params.collection),
      creating = String(req.params.slug) === "new";
    if (!collection)
      return render(res, "message", "Collection unavailable", {}, 404);
    const entry = {
      slug: creating ? field(req, "slug").trim() : String(req.params.slug),
      title: field(req, "title").trim(),
      category: field(req, "category"),
      summary: field(req, "summary").trim(),
      body: field(req, "body").trim(),
    };
    const bad = (error: string, status: number) =>
      render(
        res,
        "edit",
        creating ? "Add entry" : "Edit entry",
        { collection, entry, categories, creating, error },
        status,
      );
    if (
      !slugPattern.test(entry.slug) ||
      entry.slug === "new" ||
      entry.slug.length > 80 ||
      !entry.title ||
      entry.title.length > 100 ||
      !categories.some((c) => c === entry.category) ||
      !entry.summary ||
      entry.summary.length > 280 ||
      !entry.body ||
      entry.body.length > 12000
    )
      return bad(
        "Check the slug, category, and length limits for each field.",
        400,
      );
    const args = [
      entry.slug,
      entry.title,
      entry.category,
      entry.summary,
      entry.body,
    ];
    const changed = creating
      ? await db.query(
          `INSERT INTO ${collection}(slug,title,category,summary,body) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING RETURNING slug`,
          args,
        )
      : await db.query(
          `UPDATE ${collection} SET title=$2,category=$3,summary=$4,body=$5,updated_at=now() WHERE slug=$1 RETURNING slug`,
          args,
        );
    if (!changed.rows.length)
      return bad(
        creating
          ? "An entry with this slug already exists."
          : "This entry is unavailable.",
        creating ? 409 : 404,
      );
    res.redirect(303, "/admin");
  });
  app.use((_req, res) =>
    render(
      res,
      "message",
      "Page unavailable",
      { message: "Find more in the prompt library." },
      404,
    ),
  );
  app.use(
    (error: unknown, _req: Request, res: Response, next: NextFunction) => {
      if (res.headersSent) return next(error);
      const status =
        typeof error === "object" &&
        error &&
        "status" in error &&
        error.status === 413
          ? 413
          : 500;
      if (status === 500)
        console.error(
          "Request failed",
          error instanceof Error ? error.name : "Unknown error",
        );
      render(
        res,
        "message",
        status === 413 ? "Request too large" : "Something went wrong",
        {},
        status,
      );
    },
  );
  return app;
}
