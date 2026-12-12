import type { MetadataRoute } from "next";
import { prisma } from "@/lib/db";

const SITE_URL = "https://horecago.tech";

export const dynamic = "force-dynamic";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const now = new Date();

  const staticEntries: MetadataRoute.Sitemap = [
    {
      url: `${SITE_URL}/`,
      lastModified: now,
      changeFrequency: "weekly",
      priority: 1.0,
    },
    {
      url: `${SITE_URL}/for-hotels`,
      lastModified: now,
      changeFrequency: "weekly",
      priority: 0.9,
    },
    {
      url: `${SITE_URL}/for-workers`,
      lastModified: now,
      changeFrequency: "weekly",
      priority: 0.9,
    },
    {
      url: `${SITE_URL}/feed`,
      lastModified: now,
      changeFrequency: "hourly",
      priority: 0.85,
    },
    {
      url: `${SITE_URL}/privacy`,
      lastModified: now,
      changeFrequency: "monthly",
      priority: 0.3,
    },
  ];

  try {
    const openShifts = await prisma.shift.findMany({
      where: {
        status: "OPEN",
        visibility: "PUBLIC",
        shiftEnd: { gt: now },
      },
      select: {
        id: true,
        createdAt: true,
      },
      orderBy: { shiftStart: "asc" },
      take: 500,
    });

    const shiftEntries: MetadataRoute.Sitemap = openShifts.map((s) => ({
      url: `${SITE_URL}/shift/${s.id}`,
      lastModified: s.createdAt,
      changeFrequency: "daily",
      priority: 0.7,
    }));

    return [...staticEntries, ...shiftEntries];
  } catch {
    return staticEntries;
  }
}
