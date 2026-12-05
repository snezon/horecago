import { redirect } from "next/navigation";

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
