export function StockHint() {
  return (
    <p className="text-xs leading-5 text-muted-foreground">
      To start ADE without your changes, run{" "}
      <code className="rounded-xs border border-border bg-background px-1.5 py-0.5 font-mono text-xs text-foreground">
        ade --stock
      </code>
    </p>
  );
}
