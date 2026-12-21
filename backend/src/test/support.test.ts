import { beforeAll, describe, expect, it, vi } from "vitest";
import { config as loadDotenv } from "dotenv";
import type { FastifyInstance } from "fastify";

const TEST_DB = process.env.TEST_DATABASE_URL?.trim();
const mainDb = loadDotenv({ processEnv: {} }).parsed?.DATABASE_URL?.trim();
const enabled = Boolean(TEST_DB) && TEST_DB !== mainDb;

vi.setConfig({ testTimeout: 180_000, hookTimeout: 180_000 });

/** Contact messages: who they reach, who can read them, and password requests from the login page. */
describe.skipIf(!enabled)("Contact and inbox", () => {
  let app: FastifyInstance;
  let db: ReturnType<typeof import("../db/client.js").getDb>;
  let schema: typeof import("../db/schema/index.js");
  const tag = Date.now();
  const ws = { A: { tenantId: "", workspaceId: "" }, B: { tenantId: "", workspaceId: "" } };
  const cookies: Record<string, string> = {};
  const email = (key: string) => `${key}.${tag}@support.test`.toLowerCase();

  async function call(who: string | null, method: "GET" | "POST", url: string, payload?: object) {
    return app.inject({ method, url, payload, headers: who ? { cookie: cookies[who]! } : {} });
  }
  const inWs = (w: "A" | "B", path = "") => `/v1/workspaces/${ws[w].workspaceId}/support${path}`;

  async function signIn(key: string, password = "pw-123456") {
    const res = await app.inject({ method: "POST", url: "/v1/auth/login", payload: { email: email(key), password } });
    if (res.statusCode === 200) cookies[key] = String(res.headers["set-cookie"]).split(";")[0]!;
    return res;
  }

  async function makeUser(key: string, role: string | null, w: "A" | "B" = "A") {
    const { hashPassword } = await import("../auth/password.js");
    const { newId } = await import("../utils/ids.js");
    const id = newId("usr");
    await db
      .insert(schema.users)
      .values({ id, email: email(key), name: key, passwordHash: await hashPassword("pw-123456"), isPlatformAdmin: role === null });
    if (role) {
      await db.insert(schema.memberships).values({ id: newId("mem"), ...ws[w], userId: id, role: role as never });
    }
    expect((await signIn(key)).statusCode).toBe(200);
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB!;
    process.env.DATABASE_URL_UNPOOLED = TEST_DB!;
    process.env.AUTH_SECRET = process.env.AUTH_SECRET || "test-secret-test-secret";
    process.env.NODE_ENV = "test";
    const pg = (await import("pg")).default;
    const { drizzle } = await import("drizzle-orm/node-postgres");
    const { migrate } = await import("drizzle-orm/node-postgres/migrator");
    const path = await import("node:path");
    const { fileURLToPath } = await import("node:url");
    const pool = new pg.Pool({ connectionString: TEST_DB });
    await migrate(drizzle(pool), {
      migrationsFolder: path.join(path.dirname(fileURLToPath(import.meta.url)), "../db/migrations"),
    });
    await pool.end();

    schema = await import("../db/schema/index.js");
    db = (await import("../db/client.js")).getDb();
    app = await (await import("../app.js")).buildApp({ logger: false });
    const { newId } = await import("../utils/ids.js");
    for (const w of ["A", "B"] as const) {
      ws[w] = { tenantId: newId("ten"), workspaceId: newId("ws") };
      await db.insert(schema.tenants).values({ id: ws[w].tenantId, name: `Tenant ${w}` });
      await db.insert(schema.workspaces).values({ id: ws[w].workspaceId, tenantId: ws[w].tenantId, name: `WS ${w}` });
    }
    await makeUser("owner", null);
    await makeUser("admin", "tenant_admin");
    await makeUser("researcher", "researcher");
    await makeUser("partner", "partner");
    await makeUser("adminB", "tenant_admin", "B");
  });

  it("sends a member's message to their tenant admin only, and carries the reply back", async () => {
    const sent = await call("researcher", "POST", inWs("A"), { subject: "Import fails", message: "My CSV won't load" });
    expect(sent.statusCode, sent.body).toBe(200);
    const { id, target } = sent.json();
    expect(target).toBe("tenant");

    const inbox = (await call("admin", "GET", inWs("A", "/inbox"))).json();
    expect(inbox.counts).toEqual({ open: 1, resolved: 0, unread: 1 });
    expect(inbox.tickets[0]).toMatchObject({ id, requesterName: "researcher", requesterRole: "researcher", unread: true });
    const bell = (await call("admin", "GET", `/v1/workspaces/${ws.A.workspaceId}/notifications`)).json();
    expect(bell.items.map((i: { key: string }) => i.key)).toContain("support_inbox");

    // Nobody else can read it or see the inbox
    expect((await call("partner", "GET", inWs("A", `/${id}`))).statusCode).toBe(404);
    expect((await call("partner", "POST", inWs("A", `/${id}/messages`), { message: "hi" })).statusCode).toBe(404);
    expect((await call("researcher", "GET", inWs("A", "/inbox"))).statusCode).toBe(403);
    expect((await call("adminB", "GET", inWs("A", "/inbox"))).statusCode).toBe(403);
    expect((await call("adminB", "GET", inWs("B", `/${id}`))).statusCode).toBe(404);
    expect((await call("owner", "GET", `/v1/platform/support/${id}`)).statusCode).toBe(404);
    expect((await call("admin", "GET", "/v1/platform/support")).statusCode).toBe(403);

    // Opening marks it read; the reply reaches the member; writing again reopens it
    await call("admin", "GET", inWs("A", `/${id}`));
    expect((await call("admin", "GET", inWs("A", "/inbox"))).json().counts.unread).toBe(0);
    expect((await call("admin", "POST", inWs("A", `/${id}/messages`), { message: "Use UTF-8" })).statusCode).toBe(200);
    expect((await call("admin", "POST", inWs("A", `/${id}/status`), { status: "resolved" })).statusCode).toBe(200);
    const mine = (await call("researcher", "GET", inWs("A"))).json();
    expect(mine.tickets[0]).toMatchObject({ id, unread: true, status: "resolved", mine: true });
    const thread = (await call("researcher", "GET", inWs("A", `/${id}`))).json();
    expect(thread.messages.map((m: { body: string }) => m.body)).toEqual(["My CSV won't load", "Use UTF-8"]);
    await call("researcher", "POST", inWs("A", `/${id}/messages`), { message: "Still broken" });
    expect((await call("admin", "GET", inWs("A", "/inbox"))).json().counts).toEqual({ open: 1, resolved: 0, unread: 1 });
  });

  it("lets a tenant admin forward a message; the platform admin then answers as the Insyder team", async () => {
    const id = (await call("admin", "GET", inWs("A", "/inbox"))).json().tickets[0].id as string;
    expect((await call("researcher", "POST", inWs("A", `/${id}/forward`))).statusCode).toBe(403);
    expect((await call("admin", "POST", inWs("A", `/${id}/forward`))).statusCode).toBe(200);
    expect((await call("admin", "POST", inWs("A", `/${id}/forward`))).statusCode).toBe(409);
    const platform = (await call("owner", "GET", "/v1/platform/support")).json();
    expect(platform.tickets.find((t: { id: string }) => t.id === id)).toMatchObject({ companyName: "Tenant A", forwardedByName: "admin", unread: true });
    // Still visible to the admin, without counting as their unread
    expect((await call("admin", "GET", inWs("A", "/inbox"))).json().counts).toEqual({ open: 1, resolved: 0, unread: 0 });
    await call("owner", "POST", `/v1/platform/support/${id}/messages`, { message: "Fixed on our side" });
    const last = (await call("researcher", "GET", inWs("A", `/${id}`))).json().messages.at(-1);
    expect(last).toMatchObject({ authorName: "Insyder team", side: "platform", body: "Fixed on our side" });
  });

  it("sends a tenant admin's own message to the platform admin", async () => {
    expect((await call("adminB", "GET", inWs("B"))).json().goesTo).toBe("platform");
    const { id, target } = (await call("adminB", "POST", inWs("B"), { subject: "Billing", message: "Question" })).json();
    expect(target).toBe("platform");
    expect((await call("owner", "GET", `/v1/platform/support/${id}`)).statusCode).toBe(200);
  });

  it("files password requests from the login page without revealing accounts, and resets only that person", async () => {
    const ask = (address: string, note?: string) => call(null, "POST", "/v1/auth/password-help", { email: address, note });
    const unknown = await ask(`nobody.${tag}@support.test`);
    const known = await ask(email("partner"), "Call me on 123");
    expect(unknown.statusCode).toBe(200);
    expect(known.body).toBe(unknown.body);
    await ask(email("partner")); // a second request doesn't pile up
    await ask(email("owner")); // the platform admin never appears in an inbox

    const requests = (await call("admin", "GET", inWs("A", "/inbox")))
      .json()
      .tickets.filter((t: { kind: string }) => t.kind === "password_reset");
    expect(requests).toHaveLength(1);
    expect(requests[0].requesterEmail).toBe(email("partner"));

    // Asking changes nothing by itself
    expect((await signIn("partner")).statusCode).toBe(200);
    const url = inWs("A", `/${requests[0].id}/reset-password`);
    expect((await call("partner", "POST", url)).statusCode).toBe(403);
    const reset = await call("admin", "POST", url);
    expect(reset.statusCode, reset.body).toBe(200);
    expect((await call("admin", "POST", url)).statusCode).toBe(409);
    expect((await signIn("partner")).statusCode).toBe(401);
    const back = await signIn("partner", reset.json().tempPassword);
    expect(back.json().user.mustChangePassword).toBe(true);
    // The password itself is never written into the conversation
    const thread = await call("admin", "GET", inWs("A", `/${requests[0].id}`));
    expect(thread.body).not.toContain(reset.json().tempPassword);
  });

  it("sends a tenant admin's password request to the platform admin, who can reset it", async () => {
    await call(null, "POST", "/v1/auth/password-help", { email: email("adminB") });
    const t = (await call("owner", "GET", "/v1/platform/support"))
      .json()
      .tickets.find((x: { kind: string }) => x.kind === "password_reset");
    expect(t.requesterEmail).toBe(email("adminB"));
    const reset = await call("owner", "POST", `/v1/platform/support/${t.id}/reset-password`);
    expect(reset.statusCode, reset.body).toBe(200);
    expect((await call("adminB", "GET", inWs("B"))).statusCode).toBe(401);
    expect((await signIn("adminB", reset.json().tempPassword)).statusCode).toBe(200);
  });
});
