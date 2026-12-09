import { redirect, notFound } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { reputationFor } from "@/lib/domain/reputation";
import { visibleReviewsFor } from "@/lib/domain/reviews";
import { ReputationCard } from "@/app/_components/ReputationCard";
import { ReviewList } from "@/app/_components/ReviewList";

/**
 * Страница работодателя. Контакты здесь не показываем: они и так открываются
 * после отклика, а эта страница нужна до него — посмотреть, к кому идёшь.
 */
export const dynamic = "force-dynamic";

export default async function EmployerPage({ params }: { params: { id: string } }) {
  const viewer = await getCurrentUser();
  if (!viewer) redirect("/login");

  const employer = await prisma.user.findUnique({
    where: { id: params.id },
    include: { hrProfile: true },
  });
  if (!employer || employer.role !== "HR") notFound();

  const [reputation, reviews, shiftsPosted, completedShifts] = await Promise.all([
    reputationFor(employer.id),
    visibleReviewsFor(employer.id),
    prisma.shift.count({ where: { hrId: employer.id } }),
    prisma.application.count({
      where: {
        shift: { hrId: employer.id },
        status: "HIRED",
        outcome: "SHOWED",
      },
    }),
  ]);

  return (
    <div className="max-w-2xl mx-auto space-y-6">
      <div>
        <h1 className="text-3xl font-bold">
          {employer.hrProfile?.hotelName ?? "Работодатель"}
        </h1>
        <p className="text-sm text-ink-500 mt-1">
          Смен опубликовано: {shiftsPosted}
        </p>
      </div>

      <ReputationCard
        reputation={reputation}
        shiftsLabel="Проведено смен"
        shiftsCountOverride={completedShifts}
      />

      <section className="space-y-3">
        <h2 className="section-title">Отзывы работников</h2>
        <ReviewList reviews={reviews} />
      </section>
    </div>
  );
}
