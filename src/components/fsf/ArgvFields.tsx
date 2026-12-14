import { X } from "lucide-react";

const MONO_INPUT =
  "h-[var(--control-height-md)] w-full min-w-0 rounded-md border border-border bg-surface px-3 font-mono text-(length:--text-xs) text-foreground placeholder:text-muted-foreground/70 disabled:opacity-(--opacity-disabled)";

export function ArgvFields({
  args,
  onChange,
  disabled,
  label = "Arguments",
  help = "One argv item per row. Nothing is expanded by a shell.",
  firstPlaceholder = "--profile",
  itemName = "Argument",
}: {
  args: string[];
  onChange: (args: string[]) => void;
  disabled: boolean;
  label?: string;
  help?: string;
  firstPlaceholder?: string;
  itemName?: string;
}) {
  const update = (index: number, value: string) => {
    const next = args.map((arg, i) => (i === index ? value : arg));
    const last = next.at(-1);
    onChange(last ? [...next, ""] : next);
  };
  const remove = (index: number) => {
    const next = args.filter((_, i) => i !== index);
    onChange(next.length ? (next.at(-1) ? [...next, ""] : next) : [""]);
  };
  return (
    <div className="grid gap-2">
      <div className="label-mono">{label}</div>
      <p className="text-xs leading-normal text-(--text-secondary)">{help}</p>
      {args.map((arg, index) => (
        <div key={index} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
          <input
            className={MONO_INPUT}
            value={arg}
            onChange={(event) => update(index, event.target.value)}
            placeholder={index === 0 ? firstPlaceholder : "Next argument"}
            aria-label={`${itemName} ${index + 1}`}
            spellCheck={false}
            disabled={disabled}
          />
          {args.length > 1 && (
            <button
              type="button"
              onClick={() => remove(index)}
              aria-label={`Remove argument ${index + 1}`}
              disabled={disabled}
              className="grid size-7 place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-foreground/[0.04] hover:text-foreground"
            >
              <X className="size-3.5" strokeWidth={1.5} aria-hidden />
            </button>
          )}
        </div>
      ))}
    </div>
  );
}
