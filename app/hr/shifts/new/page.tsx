import { redirect } from "next/navigation";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { createShift } from "../actions";
import { ShiftRequirementsFields } from "@/app/_components/ShiftRequirementsFields";
import { ShiftWhenFields } from "@/app/_components/ShiftWhenFields";
import { ShiftBasicsFields } from "@/app/_components/ShiftBasicsFields";
import { ShiftPerksFields } from "@/app/_components/ShiftPerksFields";
import { repeatDefaults } from "@/lib/domain/repeat-shift";
import { getHotelContext } from "@/lib/domain/permissions";

export default async function NewShiftPage({
  searchParams,
}: {
  searchParams: { from?: string };
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login?role=HR");
  if (user.role !== "HR") redirect("/");

  const ctx = await getHotelContext(user.id);
  if (!ctx || !ctx.can("SHIFTS")) redirect("/hr");

  const [positions, departments, grades] = await Promise.all([
    prisma.position.findMany({ orderBy: { id: "asc" } }),
    prisma.department.findMany({ where: { orgId: ctx.org.id }, orderBy: { name: "asc" } }),
    prisma.positionGrade.findMany({
      where: { orgId: ctx.org.id },
      include: { position: true },
      orderBy: [{ positionId: "asc" }, { baseHourlyRate: "asc" }],
    }),
  ]);

  const source = searchParams.from
    ? await prisma.shift.findFirst({
        where: {
          id: searchParams.from,
          OR: [{ orgId: ctx.org.id }, { hrId: user.id }],
        },
      })
    : null;
  const defaults = source ? repeatDefaults(source) : null;

  const canDispatch = ctx.can("AGENCIES");
  const defaultDepartmentName =
    departments.find((d) => d.id === source?.departmentId)?.name ??
    ctx.membership.department ??
    "";
  const defaultGradeName =
    grades.find((g) => g.id === source?.gradeId)?.name ?? "";

  return (
    <div className="max-w-2xl mx-auto px-4 sm:px-6 pb-10">
      <Link href="/hr" className="inline-flex items-center gap-1.5 text-sm text-black/50 hover:text-[#111111] mb-6">
        <ArrowLeft className="w-4 h-4" /> К сменам отеля
      </Link>
      <div className="mb-6">
        <h1 className="text-3xl font-medium tracking-[-0.02em] text-[#111111] mb-1.5">
          {defaults
            ? "Повтор заявки"
            : canDispatch
              ? "Новая смена"
              : "Запрос на персонал"}
        </h1>
        <p className="text-black/55 font-light text-sm">
          {canDispatch
            ? "Смена сразу уйдёт аккредитованным агентствам отеля. Заявки ближе 72 часов автоматически помечаются как Экстрастафф."
            : "Запрос попадёт HR отеля — они проверят ставку и отправят его аккредитованным агентствам. Запросы ближе 72 часов помечаются как Экстрастафф."}
        </p>
      </div>
      <form action={createShift} className="card space-y-5">
        <ShiftBasicsFields
          positions={positions}
          values={{
            positionId: defaults?.positionId,
            headcount: defaults?.headcount,
            title: defaults?.title,
            description: defaults?.description,
          }}
        />

        {/* VMS поля: ЦФО (выбор или свободный ввод) + Грейд (выбор или свободный ввод) */}
        <datalist id="shift-departments-list">
          {departments.map((d) => (
            <option key={d.id} value={d.name} />
          ))}
        </datalist>
        <datalist id="shift-grades-list">
          {grades.map((g) => (
            <option key={g.id} value={g.name}>
              {g.position.name} · {g.baseHourlyRate} ₽/ч
            </option>
          ))}
        </datalist>

        <div className="grid sm:grid-cols-2 gap-4 pt-2 border-t border-ink-100">
          <div>
            <label className="label">Подразделение / ЦФО (для 1С и УПД)</label>
            <input
              name="departmentName"
              list="shift-departments-list"
              defaultValue={defaultDepartmentName}
              placeholder="Выберите или введите (напр. Хаускипинг)"
              className="input"
            />
            <p className="text-[11px] text-ink-400 mt-1">
              Можно выбрать из списка или вписать новое — оно сохранится автоматически.
            </p>
          </div>
          <div>
            <label className="label">Грейд / уровень (необязательно)</label>
            <input
              name="gradeName"
              list="shift-grades-list"
              defaultValue={defaultGradeName}
              placeholder="Выберите или введите (напр. Старший / Грейд 2)"
              className="input"
            />
            <p className="text-[11px] text-ink-400 mt-1">
              Если ввести новый грейд и ставку ₽/ч, он добавится в справочник отеля.
            </p>
          </div>
        </div>

        <ShiftWhenFields values={{ kind: defaults?.kind, workHoursPerDay: defaults?.workHoursPerDay }} />

        <div className="grid sm:grid-cols-3 gap-4">
          <div>
            <label className="label">Целевая ставка, ₽/час</label>
            <input
              name="hourlyRate"
              type="number"
              min={0}
              step={10}
              className="input"
              placeholder="550"
              defaultValue={source?.hourlyRate ?? ""}
            />
          </div>
          <div>
            <label className="label">Итого за смену, ₽</label>
            <input
              name="payment"
              type="number"
              min={0}
              step={100}
              className="input"
              placeholder="Авто из ₽/ч"
              defaultValue={defaults?.payment ?? ""}
            />
          </div>
          <div>
            <label className="label">Доп. (опц.)</label>
            <input name="paymentNote" className="input" placeholder="форма, обед" defaultValue={defaults?.paymentNote ?? ""} />
          </div>
        </div>

        {canDispatch && (
          <div className="p-3.5 rounded-xl bg-[#F4F4F5] space-y-2">
            <div className="text-xs font-medium uppercase tracking-wide text-black/55">
              Кому показать заявку
            </div>
            <div className="flex flex-wrap gap-4 text-sm">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="radio"
                  name="visibility"
                  value="PUBLIC"
                  defaultChecked={(source?.visibility ?? "PUBLIC") === "PUBLIC"}
                />
                <span>Агентствам + свободным исполнителям рядом</span>
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="radio"
                  name="visibility"
                  value="AGENCIES_ONLY"
                  defaultChecked={source?.visibility === "AGENCIES_ONLY"}
                />
                <span>Только HR-агентствам</span>
              </label>
            </div>
          </div>
        )}

        <div>
          <label className="label">Адрес объекта</label>
          <input
            name="address"
            className="input"
            required
            defaultValue={defaults?.address ?? ctx.org.address ?? user.hrProfile?.address ?? ""}
          />
        </div>

        <ShiftPerksFields values={defaults ?? {}} kind={defaults?.kind} />

        <ShiftRequirementsFields values={defaults ?? {}} employerCity={ctx.org.city ?? user.hrProfile?.city ?? ""} />

        <button className="btn-primary w-full !py-3">
          {canDispatch ? "Опубликовать смену" : "Отправить запрос HR отеля"}
        </button>
      </form>
    </div>
  );
}
