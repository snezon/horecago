import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

export default function AgencyIndexPage({
  searchParams,
}: {
  searchParams: { sent?: string };
}) {
  if (searchParams.sent) {
    redirect(`/agency/workers?ok=added`);
  }
  redirect("/agency/shifts");
}
