const STEPS = [
  ["Create a check", "Give your website a name and enter its URL. Choose how often to check it."],
  [
    "Choose who gets alerts",
    "Send failures to a team chat, an inbox, or a webhook. Include your own instructions for fixing the issue.",
  ],
  [
    "We notify on recovery",
    "When the check passes again, the same channels get a recovery alert. Review the outage in your overview.",
  ],
];

export function HowItWorks() {
  return (
    <section id="how-it-works" className="border-y bg-background">
      <div className="mx-auto max-w-[1240px] px-5 py-16 sm:px-8 lg:py-20">
        <h2 className="mb-10 text-4xl font-extrabold tracking-[-.045em]">How it works</h2>
        <ol className="grid gap-8 md:grid-cols-3 lg:gap-14">
          {STEPS.map(([title, body], index) => (
            <li key={title}>
              <div
                aria-hidden
                className="mb-4 flex items-center gap-4 font-mono text-sm font-medium text-primary"
              >
                <span className="grid size-9 place-items-center rounded-full bg-primary text-white">
                  0{index + 1}
                </span>
                <span className="flex-1 border-t border-dashed border-primary/35" />
              </div>
              <h3 className="text-xl font-bold tracking-tight">{title}</h3>
              <p className="mt-2 leading-relaxed text-muted-foreground">{body}</p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
