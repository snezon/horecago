"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

function isNavItemActive(pathname: string, href: string): boolean {
  if (!pathname || !href || href.startsWith("/#")) return false;
  if (href === "/") return pathname === "/";
  if (href === "/hr") {
    return pathname === "/hr" || pathname.startsWith("/hr/shifts");
  }
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function PillLink({
  href,
  children,
  variant = "default",
}: {
  href: string;
  children: React.ReactNode;
  variant?: "default" | "admin";
}) {
  const pathname = usePathname() ?? "";
  const active = isNavItemActive(pathname, href);

  if (variant === "admin") {
    return (
      <Link
        href={href}
        aria-current={active ? "page" : undefined}
        className={`px-3 py-1.5 rounded-full font-medium transition-colors whitespace-nowrap shrink-0 ${
          active
            ? "bg-[#4F46E5] text-white"
            : "border border-[#C7D2FE] text-[#4338CA] hover:bg-[#EEF2FF]"
        }`}
      >
        {children}
      </Link>
    );
  }

  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={`px-2.5 xl:px-3 py-1.5 rounded-full transition-colors whitespace-nowrap shrink-0 ${
        active
          ? "bg-[#EEF2FF] text-[#4338CA] font-medium"
          : "text-black/60 hover:bg-black/[0.05] hover:text-black"
      }`}
    >
      {children}
    </Link>
  );
}

export function MobileNavLink({
  href,
  children,
  variant = "default",
}: {
  href: string;
  children: React.ReactNode;
  variant?: "default" | "admin";
}) {
  const pathname = usePathname() ?? "";
  const active = isNavItemActive(pathname, href);

  if (variant === "admin") {
    return (
      <Link
        href={href}
        aria-current={active ? "page" : undefined}
        className={`px-3 py-1 rounded-full whitespace-nowrap transition-colors shrink-0 ${
          active
            ? "bg-[#4F46E5] text-white border border-[#4F46E5] shadow-[0_2px_10px_rgba(79,70,229,0.2)]"
            : "bg-white/95 border border-[#C7D2FE] text-[#4338CA] hover:bg-[#EEF2FF]"
        }`}
      >
        {children}
      </Link>
    );
  }

  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={`px-2.5 py-1 rounded-full whitespace-nowrap transition-colors shrink-0 ${
        active
          ? "bg-[#EEF2FF] border border-[#C7D2FE] text-[#4338CA] font-semibold shadow-[0_2px_10px_rgba(79,70,229,0.1)]"
          : "bg-white/95 border border-black/[0.08] shadow-[0_2px_10px_rgba(0,0,0,0.04)] text-[#111111]/75 hover:text-[#111111]"
      }`}
    >
      {children}
    </Link>
  );
}
