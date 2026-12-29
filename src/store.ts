/**
 * Minimal file-based store, standing in for a real database.
 *
 * Deliberately dumb: everything lives in one JSON file, loaded and saved
 * whole. This is a prototype, not a concurrency-safe backend. Swapping this
 * module out for Postgres/Supabase (to eventually share a backend with
 * blog.tricitylabs.com) means only this file changes — every caller goes
 * through the repository functions below, never touches the JSON directly.
 */

import * as fs from "node:fs";
import * as path from "node:path";
import * as crypto from "node:crypto";
import { writeFileAtomic } from "./fsAtomic";
import {
  OrgProfile,
  ContentBrief,
  Article,
  AuthorProfile,
  BacklinkCandidate,
} from "./types";
import { NarrativeDocument } from "./verity/types";
import { ScheduledJob } from "./scheduler/types";

const DATA_DIR = path.join(__dirname, "..", "data");
const DB_PATH = path.join(DATA_DIR, "store.json");
const BACKUP_DIR = path.join(DATA_DIR, "backups");
const MAX_BACKUPS = 20;

interface DB {
  orgs: OrgProfile[];
  briefs: ContentBrief[];
  articles: Article[];
  backlinks: BacklinkCandidate[];
  narrativeDocs: NarrativeDocument[];
  scheduledJobs: ScheduledJob[];
}

function emptyDb(): DB {
  return { orgs: [], briefs: [], articles: [], backlinks: [], narrativeDocs: [], scheduledJobs: [] };
}

/**
 * Snapshots the CURRENT on-disk store.json into data/backups/ before it
 * gets overwritten, then prunes to the most recent MAX_BACKUPS. Called
 * from save(), before the new content is written, so there's always a
 * recoverable "last known state" even if the new write itself turns out
 * to be bad -- a caller-side bug, not just disk-level corruption.
 */
function snapshotBeforeWrite(): void {
  if (!fs.existsSync(DB_PATH)) return;
  if (!fs.existsSync(BACKUP_DIR)) fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  fs.copyFileSync(DB_PATH, path.join(BACKUP_DIR, `store-${stamp}.json`));

  const files = fs
    .readdirSync(BACKUP_DIR)
    .filter((f) => f.startsWith("store-") && f.endsWith(".json"))
    .sort(); // ISO-ish timestamp filenames sort chronologically
  const excess = files.length - MAX_BACKUPS;
  for (let i = 0; i < excess; i++) fs.unlinkSync(path.join(BACKUP_DIR, files[i]));
}

function listBackupsNewestFirst(): string[] {
  if (!fs.existsSync(BACKUP_DIR)) return [];
  return fs
    .readdirSync(BACKUP_DIR)
    .filter((f) => f.startsWith("store-") && f.endsWith(".json"))
    .sort()
    .reverse()
    .map((f) => path.join(BACKUP_DIR, f));
}

/** Basenames only, newest first -- for `blg backups` / dashboard display. */
export function listBackups(): string[] {
  return listBackupsNewestFirst().map((p) => path.basename(p));
}

/**
 * If store.json is corrupt (shouldn't happen with atomic writes, but a
 * synced/mounted folder or a truly bad disk write can still do it), walk
 * backups newest-first until one parses cleanly, restore it as the new
 * store.json, and preserve the corrupted file for inspection rather than
 * silently deleting evidence of what went wrong.
 */
function recoverFromCorruption(parseError: Error): DB {
  console.error(`[store] data/store.json failed to parse (${parseError.message}). Attempting recovery from backups...`);
  const corruptPath = `${DB_PATH}.corrupted-${new Date().toISOString().replace(/[:.]/g, "-")}`;
  fs.copyFileSync(DB_PATH, corruptPath);

  for (const backupPath of listBackupsNewestFirst()) {
    try {
      const parsed = JSON.parse(fs.readFileSync(backupPath, "utf-8")) as Partial<DB>;
      const recovered = { ...emptyDb(), ...parsed };
      writeFileAtomic(DB_PATH, JSON.stringify(recovered, null, 2));
      console.error(
        `[store] Recovered from ${path.basename(backupPath)}. The corrupted file was preserved at ${corruptPath} for inspection.`
      );
      return recovered;
    } catch {
      continue; // this backup is also bad -- try the next-older one
    }
  }

  throw new Error(
    `data/store.json is corrupted and no valid backup could be found in data/backups/. The corrupted file was preserved at ${corruptPath}. Manual recovery needed.`
  );
}

function load(): DB {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(DB_PATH)) {
    save(emptyDb());
  }
  const raw = fs.readFileSync(DB_PATH, "utf-8");
  try {
    const parsed = JSON.parse(raw) as Partial<DB>;
    // Backfill any collections added after this store.json may have been
    // created (e.g. narrativeDocs), so older data files don't crash newer code.
    return { ...emptyDb(), ...parsed };
  } catch (e) {
    return recoverFromCorruption(e as Error);
  }
}

function save(db: DB): void {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  snapshotBeforeWrite();
  writeFileAtomic(DB_PATH, JSON.stringify(db, null, 2));
}

export function newId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(6).toString("hex")}`;
}

// --- Orgs ---
export function saveOrg(org: OrgProfile): OrgProfile {
  const db = load();
  db.orgs = db.orgs.filter((o) => o.id !== org.id);
  db.orgs.push(org);
  save(db);
  return org;
}
export function getOrg(id: string): OrgProfile | undefined {
  return load().orgs.find((o) => o.id === id);
}
export function findOrgByDomain(domain: string): OrgProfile | undefined {
  return load().orgs.find((o) => o.domain === domain);
}
export function listOrgs(): OrgProfile[] {
  return load().orgs;
}
/**
 * Replaces an org's author list wholesale (simpler and less error-prone
 * than per-author add/remove for what's expected to be a short, rarely
 * changed list). Never called with invented data -- see AuthorProfile's
 * doc comment.
 */
export function setOrgAuthors(orgId: string, authors: AuthorProfile[]): OrgProfile {
  const org = getOrg(orgId);
  if (!org) throw new Error(`Unknown org: ${orgId}`);
  org.authors = authors;
  return saveOrg(org);
}
export function getAuthor(orgId: string, authorId: string): AuthorProfile | undefined {
  return getOrg(orgId)?.authors?.find((a) => a.id === authorId);
}
/**
 * Deletes an org and cascades to every article that references it, so the
 * store never ends up with orphaned articles pointing at an orgId that no
 * longer resolves. Briefs are left as-is (harmless, orphaned rows) since
 * nothing reads briefs independently of the article that was generated
 * from them.
 */
export function deleteOrg(id: string): { deletedOrg: boolean; deletedArticles: number } {
  const db = load();
  const hadOrg = db.orgs.some((o) => o.id === id);
  db.orgs = db.orgs.filter((o) => o.id !== id);
  const before = db.articles.length;
  db.articles = db.articles.filter((a) => a.orgId !== id);
  const deletedArticles = before - db.articles.length;
  save(db);
  return { deletedOrg: hadOrg, deletedArticles };
}

// --- Briefs ---
export function saveBrief(brief: ContentBrief): ContentBrief {
  const db = load();
  db.briefs = db.briefs.filter((b) => b.id !== brief.id);
  db.briefs.push(brief);
  save(db);
  return brief;
}
export function getBrief(id: string): ContentBrief | undefined {
  return load().briefs.find((b) => b.id === id);
}

// --- Articles ---
export function saveArticle(article: Article): Article {
  const db = load();
  db.articles = db.articles.filter((a) => a.id !== article.id);
  db.articles.push(article);
  save(db);
  return article;
}
export function getArticle(id: string): Article | undefined {
  return load().articles.find((a) => a.id === id);
}
export function listArticlesByOrg(orgId: string): Article[] {
  return load().articles.filter((a) => a.orgId === orgId);
}
export function deleteArticle(id: string): boolean {
  const db = load();
  const before = db.articles.length;
  db.articles = db.articles.filter((a) => a.id !== id);
  save(db);
  return db.articles.length < before;
}

// --- Backlinks (Phase 5) ---
export function saveBacklink(bl: BacklinkCandidate): BacklinkCandidate {
  const db = load();
  db.backlinks = db.backlinks.filter((b) => b.id !== bl.id);
  db.backlinks.push(bl);
  save(db);
  return bl;
}
export function getBacklink(id: string): BacklinkCandidate | undefined {
  return load().backlinks.find((b) => b.id === id);
}
export function listBacklinks(status?: BacklinkCandidate["status"]): BacklinkCandidate[] {
  const all = load().backlinks;
  return status ? all.filter((b) => b.status === status) : all;
}

// --- Narrative documents (Verity add-ons: Evidence-to-Narrative, Verified Case Studies) ---
export function saveNarrativeDoc(doc: NarrativeDocument): NarrativeDocument {
  const db = load();
  db.narrativeDocs = db.narrativeDocs.filter((d) => d.id !== doc.id);
  db.narrativeDocs.push(doc);
  save(db);
  return doc;
}
export function getNarrativeDoc(id: string): NarrativeDocument | undefined {
  return load().narrativeDocs.find((d) => d.id === id);
}
export function listNarrativeDocs(docType?: NarrativeDocument["docType"]): NarrativeDocument[] {
  const all = load().narrativeDocs;
  return docType ? all.filter((d) => d.docType === docType) : all;
}

// --- Scheduled jobs (node-cron backed recurring pipeline runs) ---
export function saveScheduledJob(job: ScheduledJob): ScheduledJob {
  const db = load();
  db.scheduledJobs = db.scheduledJobs.filter((j) => j.id !== job.id);
  db.scheduledJobs.push(job);
  save(db);
  return job;
}
export function getScheduledJob(id: string): ScheduledJob | undefined {
  return load().scheduledJobs.find((j) => j.id === id);
}
export function listScheduledJobs(): ScheduledJob[] {
  return load().scheduledJobs;
}
export function deleteScheduledJob(id: string): boolean {
  const db = load();
  const before = db.scheduledJobs.length;
  db.scheduledJobs = db.scheduledJobs.filter((j) => j.id !== id);
  save(db);
  return db.scheduledJobs.length < before;
}
/** Records the outcome of a run without requiring the caller to re-fetch/re-save the whole job object. */
export function recordScheduledJobRun(id: string, status: "success" | "error", message: string): void {
  const job = getScheduledJob(id);
  if (!job) return;
  job.lastRunAt = new Date().toISOString();
  job.lastRunStatus = status;
  job.lastRunMessage = message;
  saveScheduledJob(job);
}
