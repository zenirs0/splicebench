import { readFile } from "node:fs/promises";
import { marked } from "marked";
import sanitize from "sanitize-html";
import { strToU8, zipSync } from "fflate";
import type { Database } from "./db.js";

export const categories = [
  "Direction",
  "Story",
  "Editing",
  "Production",
  "Sound",
] as const;
export type Entry = {
  slug: string;
  title: string;
  category: string;
  summary: string;
  body: string;
};
export type Collection = "prompts" | "skills";
export const markdown = (raw: string) =>
  sanitize(marked.parse(raw, { async: false }), {
    allowedTags: [
      "h1",
      "h2",
      "h3",
      "h4",
      "h5",
      "h6",
      "p",
      "a",
      "ul",
      "ol",
      "li",
      "strong",
      "em",
      "code",
      "pre",
      "blockquote",
      "hr",
      "br",
      "table",
      "thead",
      "tbody",
      "tr",
      "th",
      "td",
      "del",
    ],
    allowedAttributes: { a: ["href", "title"] },
    allowedSchemes: ["http", "https", "mailto"],
    allowProtocolRelative: false,
  });

export function bundle(skill: Entry) {
  const manifest = {
    schemaVersion: 1,
    id: skill.slug,
    name: skill.title,
    license: "MIT",
    entrypoint: "SKILL.md",
    compatibility: "Markdown-capable AI assistants",
  };
  const title = skill.title.replace(/[\r\n]/g, " ");
  const readme = [
    "# " + title,
    skill.summary,
    "## Get started",
    "1. Extract this ZIP into a new folder.",
    "2. Open SKILL.md and preview the instructions.",
    "3. Attach SKILL.md to your assistant chat. If your assistant supports a skills folder, install it using that client’s documented workflow.",
    "4. Run the practice input and review the output before using it in a project.",
    "See manifest.json for metadata and LICENSE for terms.",
  ].join("\n\n");
  return Buffer.from(
    zipSync({
      "README.md": strToU8(readme),
      "SKILL.md": strToU8(
        "---\nname: " +
          skill.slug +
          "\ndescription: " +
          JSON.stringify(skill.summary) +
          "\n---\n\n" +
          skill.body,
      ),
      "manifest.json": strToU8(JSON.stringify(manifest, null, 2) + "\n"),
      LICENSE: strToU8(license),
    }),
  );
}
const license = await readFile(new URL("../LICENSE", import.meta.url), "utf8");

export async function getEntry(
  db: Database,
  collection: Collection,
  slug: string,
) {
  return (
    await db.query<Entry>(
      `SELECT slug,title,category,summary,body FROM ${collection} WHERE slug=$1`,
      [slug],
    )
  ).rows[0];
}
export async function seed(db: Database) {
  const seed = JSON.parse(
    await readFile(new URL("../content/seed.json", import.meta.url), "utf8"),
  ) as Record<Collection, Entry[]>;
  for (const collection of ["prompts", "skills"] as const) {
    for (const e of seed[collection]) {
      await db.query(
        `INSERT INTO ${collection}(slug,title,category,summary,body) VALUES($1,$2,$3,$4,$5)
        ON CONFLICT(slug) DO NOTHING`,
        [e.slug, e.title, e.category, e.summary, e.body],
      );
    }
  }
}
