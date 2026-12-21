import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

vi.mock("next/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/server")>();
  return { ...actual, connection: vi.fn(async () => undefined) };
});

import { GET as configGET } from "@/app/api/config/route";
import { GET as healthGET } from "@/app/api/health/route";

const ENV_KEYS = [
  "NEXT_PUBLIC_SUPABASE_URL",
  "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
  "AI_PROVIDER",
  "LISTING_PROVIDER",
  "EBAY_API_ENV",
  "SUPABASE_SECRET_KEY",
] as const;
const saved = new Map<string, string | undefined>();

beforeAll(() => {
  for (const key of ENV_KEYS) saved.set(key, process.env[key]);
});

beforeEach(() => {
  for (const key of ENV_KEYS) delete process.env[key];
});

afterEach(() => {
  for (const key of ENV_KEYS) {
    const value = saved.get(key);
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

afterAll(() => {
  for (const key of ENV_KEYS) {
    const value = saved.get(key);
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

describe("platform routes", () => {
  it("GET /api/config returns public status without secrets or invalid provider fallthrough", async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://project.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "sb_publishable_public_key";
    process.env.AI_PROVIDER = "not-valid";
    process.env.SUPABASE_SECRET_KEY = "sb_secret_must_never_be_public";
    const response = await configGET();
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const body = await response.json();
    expect(body).toMatchObject({
      storage: { kind: "supabase", configured: true },
      auth: { signupEnabled: false },
      providers: {
        ai: { id: "invalid", configured: false },
      },
    });
    const serialized = JSON.stringify(body);
    expect(serialized).not.toContain("sb_secret_must_never_be_public");
    expect(serialized).toContain("sb_publishable_public_key");
  });

  it("GET /api/health stays a liveness probe without mode/deployment env details", async () => {
    const response = await healthGET();
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toMatchObject({ status: "ok", app: "FlipKit", version: "0.2.0" });
    expect(body).not.toHaveProperty("mode");
  });
});
