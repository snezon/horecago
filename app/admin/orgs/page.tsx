import { prisma } from "@/lib/db";
import { requirePlatformAdmin } from "@/lib/guards";
import { AdminNav } from "../AdminNav";
import {
  setOrgVerified,
  adminLinkAgencyToHotel,
  adminToggleAgencyLink,
  adminUpdateHotelFactoring,
} from "./actions";

const TYPE_LABELS: Record<string, string> = {
  CLIENT: "Заказчик",
  AGENCY: "Агентство",
};

export const dynamic = "force-dynamic";

export default async function AdminOrgsPage() {
  await requirePlatformAdmin();

  const [orgs, links] = await Promise.all([
    prisma.org.findMany({
      orderBy: [{ verified: "asc" }, { createdAt: "desc" }],
      include: {
        memberships: { include: { user: true }, where: { role: "OWNER" } },
      },
    }),
    prisma.hotelAgencyLink.findMany({
      orderBy: { createdAt: "desc" },
      include: {
        clientOrg: { select: { id: true, name: true } },
        agencyOrg: { select: { id: true, name: true } },
      },
    }),
  ]);
  const clientOrgs = orgs.filter((o) => o.type === "CLIENT");
  const agencyOrgs = orgs.filter((o) => o.type === "AGENCY");

  return (
    <div className="space-y-8">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <div className="text-xs uppercase tracking-wide text-ink-500 mb-1">
            Админка платформы · Horeca.tech
          </div>
          <h1 className="text-3xl font-bold text-ink-900">Организации и факторинг</h1>
        </div>
        <AdminNav active="orgs" />
      </div>

      {orgs.length === 0 ? (
        <div className="card text-center py-12">
          <p className="text-ink-600">Организаций пока нет</p>
        </div>
      ) : (
        <div className="card !p-0 overflow-hidden overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs uppercase tracking-wide text-ink-500 border-b border-ink-100">
                <th className="px-4 py-3 font-medium">Название</th>
                <th className="px-4 py-3 font-medium">Тип</th>
                <th className="px-4 py-3 font-medium">ИНН</th>
                <th className="px-4 py-3 font-medium">Владелец</th>
                <th className="px-4 py-3 font-medium">Факторинг (Т-Банк / ROWI)</th>
                <th className="px-4 py-3 font-medium">Статус</th>
                <th className="px-4 py-3 font-medium"></th>
              </tr>
            </thead>
            <tbody>
              {orgs.map((org) => {
                const owner = org.memberships[0]?.user;
                return (
                  <tr key={org.id} className="border-b border-ink-100 last:border-0">
                    <td className="px-4 py-3 text-ink-900 font-medium">{org.name}</td>
                    <td className="px-4 py-3 text-ink-700">{TYPE_LABELS[org.type] ?? org.type}</td>
                    <td className="px-4 py-3 text-ink-700">{org.inn || "—"}</td>
                    <td className="px-4 py-3 text-ink-700">
                      {owner ? (owner.name ? `${owner.name} (${owner.email})` : owner.email) : "—"}
                    </td>
                    <td className="px-4 py-3">
                      {org.type === "CLIENT" ? (
                        <form action={adminUpdateHotelFactoring} className="flex flex-wrap items-center gap-1.5">
                          <input type="hidden" name="orgId" value={org.id} />
                          <select
                            name="agencyFactoringStatus"
                            defaultValue={org.agencyFactoringStatus}
                            className="input !py-1 !px-2 text-xs w-36"
                          >
                            <option value="NOT_CONNECTED">Не подключён</option>
                            <option value="PENDING_LIMIT">На проверке</option>
                            <option value="ACTIVE">Активен</option>
                          </select>
                          <input
                            name="agencyFactoringLimitRub"
                            type="number"
                            min={0}
                            step={1}
                            defaultValue={org.agencyFactoringLimitRub}
                            placeholder="Лимит ₽"
                            className="input !py-1 !px-2 text-xs w-28"
                          />
                          <input
                            name="agencyPaymentDays"
                            type="number"
                            min={1}
                            max={90}
                            step={1}
                            defaultValue={org.agencyPaymentDays}
                            placeholder="Дн."
                            title="Отсрочка оплаты, дней"
                            className="input !py-1 !px-2 text-xs w-16"
                          />
                          <button className="btn-secondary !px-2.5 !py-1 text-xs">Ок</button>
                        </form>
                      ) : (
                        <span className="text-xs text-ink-400">—</span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      {org.verified ? (
                        <span className="badge-success">Проверено</span>
                      ) : (
                        <span className="badge-warning">На проверке</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <form action={setOrgVerified}>
                        <input type="hidden" name="orgId" value={org.id} />
                        <input type="hidden" name="verified" value={org.verified ? "false" : "true"} />
                        <button className={org.verified ? "btn-secondary !px-4 !py-2 text-xs" : "btn-primary !px-4 !py-2 text-xs"}>
                          {org.verified ? "Снять проверку" : "Проверено"}
                        </button>
                      </form>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <div className="space-y-4">
        <div>
          <h2 className="text-xl font-bold text-ink-900">Аккредитация «Отель ↔ Агентство»</h2>
          <p className="text-sm text-ink-500">
            Только администратор платформы привязывает агентства к отелям и задаёт ставку комиссии/НДС по договору.
          </p>
        </div>

        {clientOrgs.length > 0 && agencyOrgs.length > 0 && (
          <form action={adminLinkAgencyToHotel} className="card grid sm:grid-cols-6 gap-3 items-end">
            <div className="sm:col-span-2">
              <label className="label">Отель (заказчик)</label>
              <select name="clientOrgId" className="input" required>
                {clientOrgs.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className="label">HR-агентство</label>
              <select name="agencyOrgId" className="input" required>
                {agencyOrgs.map((a) => (
                  <option key={a.id} value={a.id}>{a.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="label">НДС (%)</label>
              <select name="vatRate" defaultValue="0" className="input">
                <option value="0">0%</option>
                <option value="5">5%</option>
                <option value="7">7%</option>
                <option value="10">10%</option>
                <option value="20">20%</option>
                <option value="22">22%</option>
              </select>
            </div>
            <div>
              <label className="label">Комиссия (%)</label>
              <input name="commissionPct" type="number" step="0.5" min="0" max="30" defaultValue="10" className="input" />
            </div>
            <div className="sm:col-span-2">
              <label className="label">Номер договора</label>
              <input name="contractNumber" placeholder="№ 12/2026" className="input" />
            </div>
            <div className="sm:col-span-2">
              <label className="label">Дата договора</label>
              <input name="contractDate" placeholder="01.05.2026" className="input" />
            </div>
            <div className="sm:col-span-2">
              <button className="btn-primary w-full">Сохранить связь</button>
            </div>
          </form>
        )}

        {links.length > 0 && (
          <div className="card !p-0 overflow-hidden overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs uppercase tracking-wide text-ink-500 border-b border-ink-100">
                  <th className="px-4 py-3 font-medium">Отель</th>
                  <th className="px-4 py-3 font-medium">Агентство</th>
                  <th className="px-4 py-3 font-medium">Договор</th>
                  <th className="px-4 py-3 font-medium">НДС / Комиссия</th>
                  <th className="px-4 py-3 font-medium">Статус</th>
                  <th className="px-4 py-3 font-medium"></th>
                </tr>
              </thead>
              <tbody>
                {links.map((l) => (
                  <tr key={l.id} className="border-b border-ink-100 last:border-0">
                    <td className="px-4 py-3 font-medium text-ink-900">{l.clientOrg.name}</td>
                    <td className="px-4 py-3 text-ink-700">{l.agencyOrg.name}</td>
                    <td className="px-4 py-3 text-ink-600">{l.contractNumber || "—"}</td>
                    <td className="px-4 py-3 text-ink-700">{l.vatRate}% / {l.commissionPct}%</td>
                    <td className="px-4 py-3">
                      {l.active ? (
                        <span className="badge-success">Активна</span>
                      ) : (
                        <span className="badge-warning">Приостановлена</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <form action={adminToggleAgencyLink}>
                        <input type="hidden" name="id" value={l.id} />
                        <input type="hidden" name="active" value={l.active ? "false" : "true"} />
                        <button className="btn-secondary !px-3 !py-1.5 text-xs">
                          {l.active ? "Отключить" : "Включить"}
                        </button>
                      </form>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
