import { MarketingNav } from "@/components/marketing/nav";
import { MarketingFooter } from "@/components/marketing/footer";

export default function MarketingLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col bg-white">
      <a className="sr-only focus:not-sr-only" href="#content">Skip to content</a>
      <MarketingNav />
      <main id="content" className="flex-1">{children}</main>
      <MarketingFooter />
    </div>
  );
}
