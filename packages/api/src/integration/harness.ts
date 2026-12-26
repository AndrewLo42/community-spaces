/**
 * Shared setup for the integration tests: a real connection to a local
 * Postgres, throwaway users and groups, and callers acting as those users.
 *
 * Everything a fixture creates is tracked and deleted in `cleanup()`. Groups
 * take their memberships, events, schedules, RSVPs and notifications with them
 * (all cascade); users go last. Test groups use the slug prefix "guest-test-".
 *
 * Runs only against a local database: TEST_DATABASE_URL if set, otherwise
 * postgres://localhost:5432/community_spaces. The repo-root .env is not used
 * for the connection, so a hosted DATABASE_URL there is never touched.
 */
import { randomBytes } from "node:crypto";
import { addDays, type createGroupInput } from "@cs/core";
import { connect, eq, groups, inArray, memberships, sql, users, type Db } from "@cs/db";
import { TRPCError } from "@trpc/server";
import type { z } from "zod";
import { createCaller } from "../index";
import type { Storage } from "../storage";
import type { Context, Mailer, SessionUser } from "../trpc";
import type { EventChangeEmail } from "../lib/event-changes";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);
const DEFAULT_URL = "postgres://localhost:5432/community_spaces";

function localDatabaseUrl(): string {
  const url = process.env.TEST_DATABASE_URL || DEFAULT_URL;
  let host: string;
  try {
    host = new URL(url).hostname;
  } catch {
    throw new Error("TEST_DATABASE_URL is not a valid URL");
  }
  if (!LOCAL_HOSTS.has(host)) {
    throw new Error(`Integration tests only run against a local database; refusing host "${host}"`);
  }
  return url;
}

// Set before connect() loads the root .env, which never overrides variables already set.
process.env.DATABASE_URL = localDatabaseUrl();
// Change emails go out right after the wait; tests run the waits themselves.
process.env.EVENT_CHANGE_EMAIL_DELAY_MS = "0";

export const TZ = "America/New_York";

/** A calendar day `n` days from now, far enough out that the time of day doesn't matter. */
export function dayAhead(n: number): string {
  return new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
}
export { addDays };

const rand = () => randomBytes(4).toString("hex");

export const storageStub: Storage = {
  createUpload: async () => {
    throw new Error("uploads aren't used in integration tests");
  },
  publicUrl: (key) => `https://storage.test/${key}`,
  deleteObjects: async () => {},
};

/** Records change emails instead of sending them; `after` work is queued for the test to run. */
export class RecordingHost {
  sent: EventChangeEmail[] = [];
  queued: (() => Promise<void>)[] = [];
  mailer: Mailer = {
    sendAnnouncement: async () => {},
    sendEventChange: async (email) => {
      this.sent.push(email);
    },
  };
  after = (task: () => Promise<void>) => {
    this.queued.push(task);
  };
  /** Runs queued after-response work in order, like the host would once responses are sent. */
  async flush() {
    const tasks = this.queued.splice(0);
    for (const task of tasks) await task();
  }
}

export type Role = "member" | "moderator" | "admin" | "owner";

/**
 * On GitHub Actions, Postgres runs as a service container: the tests reach it
 * through localhost, but the server reports its Docker network address
 * (172.16.0.0/12). Accept that range there only.
 */
function isActionsServiceAddr(addr: string): boolean {
  if (process.env.GITHUB_ACTIONS !== "true") return false;
  const m = /^172\.(\d+)\.\d+\.\d+(\/32)?$/.exec(addr);
  return m !== null && Number(m[1]) >= 16 && Number(m[1]) <= 31;
}

export class Fixture {
  readonly db: Db;
  private readonly close: () => Promise<void>;
  private readonly userIds: string[] = [];
  private readonly groupIds: string[] = [];
  readonly host = new RecordingHost();

  constructor(readonly tag: string) {
    const conn = connect();
    this.db = conn.db;
    this.close = conn.close;
  }

  /** Confirms the connection really is local before any test writes to it. */
  async checkLocal() {
    const [row] = await this.db.execute<{ addr: string | null }>(sql`select inet_server_addr()::text as addr`);
    const addr = row?.addr ?? null;
    // null means a Unix socket, which is local by definition.
    if (addr !== null && !["127.0.0.1/32", "::1/128", "127.0.0.1", "::1"].includes(addr) && !isActionsServiceAddr(addr)) {
      throw new Error(`Connected to ${addr}, which isn't local; stopping`);
    }
  }

  async user(name: string): Promise<SessionUser> {
    const email = `guest-test-${this.tag}-${name.toLowerCase()}-${rand()}@example.test`;
    const [u] = await this.db.insert(users).values({ name, email }).returning({ id: users.id, email: users.email, name: users.name });
    this.userIds.push(u!.id);
    return u!;
  }

  /** Several throwaway users at once, one per name, in order. */
  async users<const N extends readonly string[]>(...names: N): Promise<{ [K in keyof N]: SessionUser }> {
    return Promise.all(names.map((n) => this.user(n))) as Promise<{ [K in keyof N]: SessionUser }>;
  }

  /** A caller acting as `user`; null for someone signed out. */
  caller(user: SessionUser | null, opts: { withMailer?: boolean; storage?: Storage } = {}) {
    const ctx: Context = { db: this.db, storage: opts.storage ?? storageStub, user };
    if (opts.withMailer) {
      ctx.mailer = this.host.mailer;
      ctx.after = this.host.after;
    }
    return createCaller(ctx);
  }

  /** A group made through the API by `owner`, so the owner's membership is real. */
  async group(owner: SessionUser, settings: Partial<z.input<typeof createGroupInput>> = {}) {
    const slug = `guest-test-${this.tag}-${rand()}`;
    const created = await this.caller(owner).group.create({ name: `Test ${this.tag}`, slug, ...settings });
    this.groupIds.push(created.id);
    return created;
  }

  /** Puts `user` in the group with this role and status, as approving or promoting them would. */
  async addMember(groupId: string, user: SessionUser, role: Role = "member", status: "active" | "pending" | "banned" = "active") {
    await this.db.insert(memberships).values({ groupId, userId: user.id, role, status });
    if (status === "active") {
      await this.db.update(groups).set({ memberCount: sql`${groups.memberCount} + 1` }).where(eq(groups.id, groupId));
    }
  }

  async cleanup() {
    try {
      if (this.groupIds.length) await this.db.delete(groups).where(inArray(groups.id, this.groupIds));
      if (this.userIds.length) await this.db.delete(users).where(inArray(users.id, this.userIds));
    } finally {
      await this.close();
    }
  }
}

/** Runs `fn` and returns the tRPC error code it throws; fails if it doesn't throw one. */
export async function errorCode(fn: () => Promise<unknown>): Promise<string> {
  try {
    await fn();
  } catch (e) {
    if (e instanceof TRPCError) return e.code;
    throw e;
  }
  throw new Error("expected a tRPC error, but the call succeeded");
}

/** The fields the event form sends, for a day `days` from now in TZ. */
export function eventForm(days: number, overrides: Record<string, unknown> = {}) {
  return {
    title: "Test event",
    date: dayAhead(days),
    startTime: "10:00",
    endTime: "12:00",
    timeZone: TZ,
    ...overrides,
  };
}
