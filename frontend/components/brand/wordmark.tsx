import Link from "next/link";
import { cn } from "@/lib/utils";
import { Logo } from "./logo";

export function Wordmark({ href = "/", className }: { href?: string; className?: string }) {
  return (
    <Link href={href} className={cn("flex items-center gap-2.5 font-heading text-xl font-extrabold tracking-[-.045em]", className)}>
      <Logo className="size-8 rounded-[9px] bg-primary p-0.5 text-white" />
      <span>SystemVitals</span>
    </Link>
  );
}
