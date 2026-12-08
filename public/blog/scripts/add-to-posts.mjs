#!/usr/bin/env node
// posts.json entry — prepend a newest-first entry from meta.json. Idempotent
// and refreshes an existing entry after recovery edits. image uses hero.jpg (SOP §2).
// Usage: node scripts/add-to-posts.mjs --slug=my-slug
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { newestFirst } from './lib/post-order.mjs';
import { isRetiredBlogSlug } from '../../../scripts/lib/retired-blog-slugs.mjs';

const args = Object.fromEntries(process.argv.slice(2).map((a) => {
  const m = a.match(/^--([^=]+)=(.*)$/); return m ? [m[1], m[2]] : [a.replace(/^--/, ""), true];
}));
const BLOG_DIR = dirname(dirname(fileURLToPath(import.meta.url)));
const slug = args.slug;
if (!slug) { console.error("error: --slug required"); process.exit(1); }
if (isRetiredBlogSlug(slug)) { console.error(`error: ${slug} is retired and must not be registered`); process.exit(1); }
const meta = JSON.parse(readFileSync(join(BLOG_DIR, slug, "meta.json"), "utf8"));
const postsPath = join(BLOG_DIR, "posts.json");
const posts = existsSync(postsPath) ? JSON.parse(readFileSync(postsPath, "utf8")) : [];

let excerpt = (meta.description || "").trim();
if (excerpt.length > 160) excerpt = excerpt.slice(0, 157).replace(/\s+\S*$/, "") + "...";

const entry = {
  slug, title: meta.title, date: meta.date, excerpt,
  tags: meta.tags || [], brand: meta.brand || "tech", author: "Nick Hughes",
  image: `/blog/${slug}/hero.jpg`, imageAlt: meta.alt || meta.title,
};
const existingIndex = posts.findIndex((post) => post.slug === slug);
if (existingIndex >= 0) {
  posts[existingIndex] = entry;
} else {
  posts.unshift(entry);
}
writeFileSync(postsPath, JSON.stringify(newestFirst(posts), null, 2) + "\n");
console.log(`add-to-posts: ${existingIndex >= 0 ? "refreshed" : "prepended"} ${slug} (${posts.length} total)`);
