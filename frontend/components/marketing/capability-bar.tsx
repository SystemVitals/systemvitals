import { Mail, MessageSquare, Send, Webhook } from "lucide-react";

export function CapabilityBar() {
  return (
    <div className="border-y bg-background/60">
      <div className="mx-auto flex max-w-[1160px] flex-col items-center justify-between gap-5 px-5 py-8 md:flex-row sm:px-8">
        <p className="text-sm font-medium text-muted-foreground">Get alerts where your team works</p>
        <ul className="grid grid-cols-2 gap-x-10 gap-y-4 sm:flex sm:gap-7 lg:gap-14">
          {[
            { Icon: Mail, name: "Email" },
            { Icon: MessageSquare, name: "Slack" },
            { Icon: Send, name: "Telegram" },
            { Icon: Webhook, name: "Webhooks" },
          ].map(({ Icon, name }) => (
            <li
              key={name}
              className="flex items-center gap-2 font-heading text-base font-bold tracking-tight text-foreground/80 lg:text-lg"
            >
              <Icon className="size-5" aria-hidden />
              {name}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
