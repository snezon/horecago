import { describe, it, expect, beforeEach } from "vitest";
import { prisma } from "@/lib/db";
import { resetDb } from "../helpers/db";
import {
  dispatchJumpPayoutForApplication,
  parseJumpPaymentState,
  runJumpPayoutSync,
} from "@/lib/domain/jump-payouts";

async function seedClosedDirectShift(opts: { walletRub: number; taxStatus?: string }) {
  const pos = await prisma.position.create({ data: { name: "Официант" } });
  const hr = await prisma.user.create({
    data: { email: "hr@hotel.test", role: "HR", name: "HR" },
  });
  const org = await prisma.org.create({
    data: {
      name: "Отель Тест",
      type: "CLIENT",
      directBalanceRub: opts.walletRub,
    },
  });
  const worker = await prisma.user.create({
    data: {
      email: "worker@test.ru",
      role: "WORKER",
      name: "Иванов Иван Иванович",
      phone: "+79991112233",
      workerProfile: {
        create: {
          inn: "310259579703",
          taxStatus: opts.taxStatus ?? "IP",
          birthDate: "1990-01-15",
          passportSeries: "4510",
          passportNumber: "123456",
          payoutMethod: "BANK_ACCOUNT",
          payoutBankAccount: "40802810500004754635",
          payoutBankBik: "044525974",
          payoutBankName: "Т-Банк",
          jumpContractorId: "777",
        },
      },
    },
  });
  const shift = await prisma.shift.create({
    data: {
      title: "Тестовая смена",
      description: "Тест",
      address: "Москва",
      kind: "HOURLY",
      shiftStart: new Date("2026-12-11T09:00:00Z"),
      shiftEnd: new Date("2026-12-11T10:00:00Z"),
      hourlyRate: 1000,
      payment: 1000,
      headcount: 1,
      hiredCount: 1,
      status: "CLOSED",
      positionId: pos.id,
      hrId: hr.id,
      orgId: org.id,
    },
  });
  const app = await prisma.application.create({
    data: {
      shiftId: shift.id,
      workerId: worker.id,
      status: "HIRED",
      outcome: "SHOWED",
      actualMinutes: 60, // 1 ч * 1000 * 0.9 = 900 ₽ к выплате
      supervisorConfirmedAt: new Date(),
      payoutChannel: "JUMP_DIRECT",
      payoutStatus: "READY",
    },
  });
  return { org, worker, shift, app };
}

describe("Jump.Finance automated payout engine (НПД + ИП)", () => {
  beforeEach(async () => {
    await resetDb();
  });

  it("parseJumpPaymentState распознаёт PAID, FAILED и PROCESSING", () => {
    expect(
      parseJumpPaymentState({
        status: { id: 1, title: "оплачена" },
        receipt: {
          links: {
            fns_url: "https://lknpd.nalog.ru/api/v1/receipt/732591337915/204a8iylmm/print",
            saved_url: "https://cdn.jump.finance/image/receipt.png",
          },
        },
      }),
    ).toEqual({
      state: "PAID",
      receiptUrl: "https://lknpd.nalog.ru/api/v1/receipt/732591337915/204a8iylmm/print",
      errorText: null,
    });

    expect(
      parseJumpPaymentState({
        status: { id: 1, code: "paid" },
        receipt: { url: "https://lknpd.nalog.ru/api/v1/receipt/123" },
      }),
    ).toEqual({
      state: "PAID",
      receiptUrl: "https://lknpd.nalog.ru/api/v1/receipt/123",
      errorText: null,
    });

    expect(
      parseJumpPaymentState({
        status: { id: 2, code: "rejected" },
        reject_reason: "Недостаточно средств на балансе",
      }),
    ).toMatchObject({
      state: "FAILED",
      errorText: "Недостаточно средств на балансе",
    });

    expect(parseJumpPaymentState({ status: { id: 3, code: "processing" } }).state).toBe(
      "PROCESSING",
    );
  });

  it("при пустом кошельке отеля не списывает баланс и фиксирует понятный payoutError", async () => {
    const { org, app } = await seedClosedDirectShift({ walletRub: 100 });
    const res = await dispatchJumpPayoutForApplication(app.id, {
      fetchImpl: async () => new Response("{}", { status: 200 }),
    });
    expect(res.outcome).toBe("WAITING_WALLET");

    const freshOrg = await prisma.org.findUniqueOrThrow({ where: { id: org.id } });
    expect(freshOrg.directBalanceRub).toBe(100);
    const freshApp = await prisma.application.findUniqueOrThrow({ where: { id: app.id } });
    expect(freshApp.payoutStatus).toBe("READY");
    expect(freshApp.payoutError).toContain("1 000");
  });

  it("списывает 100% с кошелька отеля (1000 ₽), отправляет 950 ₽ в безопасном net-режиме и по cron переводит в PAID", async () => {
    const { org, app } = await seedClosedDirectShift({ walletRub: 1200, taxStatus: "IP" });

    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      if (init?.method === "POST" && url.endsWith("/payments")) {
        const body = JSON.parse(String(init.body));
        expect(body.amount).toBe(950);
        expect(body.contractor_id).toBe(777);
        return new Response(
          JSON.stringify({ item: { id: "jp-1001", status: { id: 3, code: "processing" } } }),
          { status: 201 },
        );
      }
      if (url.includes("/payments/jp-1001")) {
        return new Response(
          JSON.stringify({
            item: {
              id: "jp-1001",
              status: { id: 1, code: "paid" },
              commission_bank: 30,
              receipt_url: "https://jump.finance/receipt/jp-1001",
            },
          }),
          { status: 200 },
        );
      }
      return new Response("{}", { status: 404 });
    };

    const dispatch = await dispatchJumpPayoutForApplication(app.id, {
      fetchImpl: mockFetch,
      withholdingMode: "net",
    });
    expect(dispatch.outcome).toBe("DISPATCHED");
    expect(dispatch.jumpPaymentId).toBe("jp-1001");

    const afterDispatchOrg = await prisma.org.findUniqueOrThrow({ where: { id: org.id } });
    expect(afterDispatchOrg.directBalanceRub).toBe(200); // 1200 - 1000 (100% gross с кошелька отеля)

    const sync = await runJumpPayoutSync({ fetchImpl: mockFetch });
    expect(sync.polledCount).toBe(1);
    expect(sync.paidCount).toBe(1);

    const paidApp = await prisma.application.findUniqueOrThrow({ where: { id: app.id } });
    expect(paidApp.payoutStatus).toBe("PAID");
    expect(paidApp.hotelWalletChargedRub).toBe(1000);
    expect(paidApp.jumpReceiptUrl).toBe("https://jump.finance/receipt/jp-1001");
    expect(paidApp.jumpBankCommissionRub).toBe(30);
    expect(paidApp.payoutError).toBeNull();
  });

  it("в режиме cabinet (удержание 5% настроено в кабинете Jump) передаёт полную сумму чека 1000 ₽", async () => {
    const { org, app } = await seedClosedDirectShift({ walletRub: 1000, taxStatus: "NPD" });

    let capturedAmount = 0;
    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      if (init?.method === "POST" && url.endsWith("/payments")) {
        const body = JSON.parse(String(init.body));
        capturedAmount = body.amount;
        return new Response(
          JSON.stringify({ item: { id: "jp-cab-1", status: { id: 1, code: "paid" } } }),
          { status: 201 },
        );
      }
      return new Response("{}", { status: 404 });
    };

    const dispatch = await dispatchJumpPayoutForApplication(app.id, {
      fetchImpl: mockFetch,
      withholdingMode: "cabinet",
    });
    expect(dispatch.outcome).toBe("PAID");
    expect(dispatch.amountRub).toBe(950);
    expect(capturedAmount).toBe(1000);

    const afterOrg = await prisma.org.findUniqueOrThrow({ where: { id: org.id } });
    expect(afterOrg.directBalanceRub).toBe(0);
  });

  it("при ошибке Jump (например 403 / нет баланса) атомарно возвращает деньги в кошелёк отеля", async () => {
    const { org, app } = await seedClosedDirectShift({ walletRub: 1000 });

    const mockFailFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          error: { title: "Доступ ограничен", detail: "Недостаточно средств на балансе Jump" },
        }),
        { status: 403 },
      );

    const res = await dispatchJumpPayoutForApplication(app.id, { fetchImpl: mockFailFetch });
    expect(res.outcome).toBe("JUMP_ERROR");
    expect(res.error).toContain("Недостаточно средств на балансе Jump");

    const refundedOrg = await prisma.org.findUniqueOrThrow({ where: { id: org.id } });
    expect(refundedOrg.directBalanceRub).toBe(1000); // 100% возврат в кошелёк!

    const revertedApp = await prisma.application.findUniqueOrThrow({ where: { id: app.id } });
    expect(revertedApp.payoutStatus).toBe("READY");
    expect(revertedApp.hotelWalletChargedRub).toBe(0);
    expect(revertedApp.payoutError).toContain("Недостаточно средств на балансе Jump");
  });
});
