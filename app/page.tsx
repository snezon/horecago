import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { HorecaShowcase } from "@/app/_components/HorecaShowcase";

export const dynamic = "force-dynamic";

export default async function Home({
  searchParams,
}: {
  searchParams?: { landing?: string };
}) {
  if (searchParams?.landing !== "1") {
    const user = await getCurrentUser();
    if (user) {
      if (user.role === "HR") redirect("/hr");
      if (user.role === "AGENCY") redirect("/agency/shifts");
      redirect("/feed");
    }
  }
  return <HorecaShowcase />;
}
