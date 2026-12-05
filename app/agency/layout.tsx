export default function AgencyLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="max-w-[1360px] mx-auto px-6 lg:px-10 py-8 sm:py-10">
      {children}
    </div>
  );
}
