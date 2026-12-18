import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("@/server/auth/repository", () => ({
  prismaAuthRepository: {
    findUserByEmail: vi.fn(async (email: string) =>
      email === "owner@test.local"
        ? {
            id: "u1",
            email,
            role: "owner",
            disabledAt: null,
            passwordHash: "hashed",
          }
        : null,
    ),
  },
}));

vi.mock("@/server/auth/crypto", () => ({
  authCrypto: {
    verifyPassword: vi.fn(async (pw: string) => pw === "secret"),
  },
}));

import { buildPropfindResponseXml, escapeXml, webdavRoutes } from "./webdav";

const basicHeader = (email: string, pw: string) =>
  `Basic ${Buffer.from(`${email}:${pw}`).toString("base64")}`;

describe("webdav routes", () => {
  it("answers OPTIONS /dav with DAV 1, 2 and Allow headers", async () => {
    const res = await webdavRoutes.request("http://localhost/dav", {
      method: "OPTIONS",
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("dav")).toBe("1, 2");
    expect(res.headers.get("allow")).toContain("PROPFIND");
    expect(res.headers.get("allow")).toContain("LOCK");
  });

  it("rejects unauthenticated PROPFIND requests with 401 Basic challenge", async () => {
    const res = await webdavRoutes.request("http://localhost/dav", {
      method: "PROPFIND",
    });
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toContain("Basic");
  });

  it("rejects Depth: infinity PROPFIND to protect low-power servers", async () => {
    const res = await webdavRoutes.request("http://localhost/dav", {
      method: "PROPFIND",
      headers: {
        authorization: basicHeader("owner@test.local", "secret"),
        depth: "infinity",
      },
    });
    expect(res.status).toBe(403);
  });

  it("supports LOCK and UNLOCK with opaquelocktoken for Finder read/write mount", async () => {
    const lockRes = await webdavRoutes.request("http://localhost/dav/test.txt", {
      method: "LOCK",
      headers: { authorization: basicHeader("owner@test.local", "secret") },
    });
    expect(lockRes.status).toBe(200);
    const token = lockRes.headers.get("lock-token");
    expect(token).toMatch(/^<opaquelocktoken:.+>$/);

    const unlockRes = await webdavRoutes.request(
      "http://localhost/dav/test.txt",
      {
        method: "UNLOCK",
        headers: {
          authorization: basicHeader("owner@test.local", "secret"),
          "lock-token": token!,
        },
      },
    );
    expect(unlockRes.status).toBe(204);
  });

  it("escapes XML special characters cleanly in PROPFIND responses", () => {
    expect(escapeXml(`a&b<c>"d"'e'`)).toBe(
      "a&amp;b&lt;c&gt;&quot;d&quot;&apos;e&apos;",
    );
    const xml = buildPropfindResponseXml([
      {
        href: "/dav/a%26b.txt",
        name: "a&b.txt",
        isCollection: false,
        sizeBytes: 42,
        mimeType: "text/plain",
        modifiedAt: new Date("2026-12-18T12:00:00Z"),
      },
    ]);
    expect(xml).toContain("<d:displayname>a&amp;b.txt</d:displayname>");
    expect(xml).toContain("<d:getcontentlength>42</d:getcontentlength>");
  });
});
