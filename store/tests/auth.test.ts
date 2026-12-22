import { beforeEach, describe, expect, it } from "vitest";
import {
  beginTotp,
  checkPassword,
  confirmTotp,
  createSession,
  findSession,
  issueSignInLink,
  redeemCode,
  redeemToken,
  setPassword,
} from "@/server/auth/accounts";
import { totpCode } from "@/server/auth/totp";
import { resetTables, testDb } from "./helpers";

const db = testDb();
const EMAIL = "owner@example.co.za";
const PASSWORD = "correct horse battery";
const step = (now: Date) => Math.floor(now.getTime() / 30_000);

beforeEach(() => resetTables(db, ["auth_users", "auth_sessions", "auth_codes"]));

describe("password sign-in", () => {
  it("accepts only the right password, and says no more for an unknown email", async () => {
    await expect(setPassword(db, EMAIL, "short")).rejects.toThrow(/at least 12/);
    const id = await setPassword(db, " Owner@Example.co.za ", PASSWORD);
    expect(await checkPassword(db, EMAIL, PASSWORD, "")).toEqual({ status: "ok", userId: id });
    expect(await checkPassword(db, EMAIL, "wrong password", "")).toEqual({ status: "wrong" });
    expect(await checkPassword(db, "nobody@example.co.za", PASSWORD, "")).toEqual({ status: "wrong" });
  });

  it("asks for the authenticator code once set up, and takes each code once", async () => {
    const id = await setPassword(db, EMAIL, PASSWORD);
    const secret = await beginTotp(db, id);
    // Not on until a code proves the app was scanned.
    expect((await checkPassword(db, EMAIL, PASSWORD, "")).status).toBe("ok");
    const now = new Date();
    await confirmTotp(db, id, totpCode(secret, step(now)), "", now);
    expect((await checkPassword(db, EMAIL, PASSWORD, "")).status).toBe("needs_code");
    expect((await checkPassword(db, EMAIL, PASSWORD, totpCode(secret, step(now)), now)).status).toBe(
      "wrong_code",
    );
    const next = new Date(now.getTime() + 30_000);
    const code = totpCode(secret, step(next));
    expect((await checkPassword(db, EMAIL, PASSWORD, code, next)).status).toBe("ok");
    expect((await checkPassword(db, EMAIL, PASSWORD, code, next)).status).toBe("wrong_code");
    await expect(beginTotp(db, id)).rejects.toThrow(/already on/);
  });

  it("matches the published RFC 6238 example", () => {
    expect(totpCode("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ", 1)).toBe("287082");
  });

  it("a new password ends every session", async () => {
    const id = await setPassword(db, EMAIL, PASSWORD);
    const { token } = await createSession(db, id, "password");
    expect(await findSession(db, token)).toMatchObject({ method: "password", email: EMAIL });
    expect(await findSession(db, token, new Date(Date.now() + 15 * 86_400_000))).toBeNull();
    await setPassword(db, EMAIL, `${PASSWORD} two`);
    expect(await findSession(db, token)).toBeNull();
  });
});

describe("emailed sign-in", () => {
  it("the link works once, and asking again replaces it", async () => {
    const first = await issueSignInLink(db, EMAIL);
    const second = await issueSignInLink(db, EMAIL);
    expect(await redeemToken(db, first.token)).toBeNull();
    expect(await redeemToken(db, second.token)).toMatchObject({ email: EMAIL });
    expect(await redeemToken(db, second.token)).toBeNull();
  });

  it("the code expires, and stops working after too many wrong tries", async () => {
    const { code, minutes } = await issueSignInLink(db, EMAIL);
    const late = new Date(Date.now() + (minutes + 1) * 60_000);
    expect(await redeemCode(db, EMAIL, code, late)).toBeNull();
    expect(await redeemCode(db, "other@example.co.za", code)).toBeNull();
    const wrong = code === "000000" ? "000001" : "000000";
    for (let i = 0; i < 10; i++) expect(await redeemCode(db, EMAIL, wrong)).toBeNull();
    expect(await redeemCode(db, EMAIL, code)).toBeNull();
    const fresh = await issueSignInLink(db, EMAIL);
    expect(await redeemCode(db, EMAIL, fresh.code)).toEqual(expect.any(String));
  });
});
