import crypto from "crypto";
import { describe, it, expect } from "vitest";
import { verifyMiniAppInitData } from "@/lib/domain/miniapp-auth";

function signInitData(paramsObj: Record<string, string>, botToken: string): string {
  const entries = Object.entries(paramsObj).sort(([a], [b]) => a.localeCompare(b));
  const dataCheckString = entries.map(([k, v]) => `${k}=${v}`).join("\n");
  const secretKey = crypto.createHmac("sha256", "WebAppData").update(botToken).digest();
  const hash = crypto.createHmac("sha256", secretKey).update(dataCheckString).digest("hex");
  const sp = new URLSearchParams({ ...paramsObj, hash });
  return sp.toString();
}

describe("Telegram & MAX Mini App HMAC initData verification", () => {
  const token = "999999999:AAFakeTestTokenForUnitTestsOnly";

  it("accepts a legitimately signed initData payload", () => {
    const nowSec = 1765000000;
    const initData = signInitData(
      {
        auth_date: String(nowSec - 30),
        start_param: "code_COSMOS-4821",
        user: JSON.stringify({
          id: 123456789,
          first_name: "Снежана",
          last_name: "Иванова",
          username: "snezhana",
        }),
      },
      token,
    );

    const res = verifyMiniAppInitData(initData, token, 3600, nowSec);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.user.id).toBe("123456789");
      expect(res.user.fullName).toBe("Снежана Иванова");
      expect(res.user.username).toBe("snezhana");
      expect(res.user.startParam).toBe("code_COSMOS-4821");
    }
  });

  it("rejects tampered user payload", () => {
    const nowSec = 1765000000;
    const initData = signInitData(
      {
        auth_date: String(nowSec - 10),
        user: JSON.stringify({ id: 100, first_name: "Ivan" }),
      },
      token,
    );
    const tampered = initData.replace("100", "999");
    const res = verifyMiniAppInitData(tampered, token, 3600, nowSec);
    expect(res.ok).toBe(false);
  });

  it("rejects expired auth_date", () => {
    const nowSec = 1765000000;
    const initData = signInitData(
      {
        auth_date: String(nowSec - 90_000),
        user: JSON.stringify({ id: 100, first_name: "Ivan" }),
      },
      token,
    );
    const res = verifyMiniAppInitData(initData, token, 3600, nowSec);
    expect(res.ok).toBe(false);
  });
});
