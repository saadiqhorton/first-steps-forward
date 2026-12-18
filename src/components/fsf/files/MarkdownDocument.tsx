import { FsfMarkdown } from "@/components/fsf/FsfMarkdown";

export function MarkdownDocument({
  content,
  className = "",
  compact = false,
}: {
  content: string;
  className?: string;
  compact?: boolean;
}) {
  return (
    <div
      className={`fsf-markdown break-words ${compact ? "text-caption leading-snug [&_*]:!my-1" : "text-sm leading-relaxed"} ${className}`}
    >
      <FsfMarkdown>{content}</FsfMarkdown>
    </div>
  );
}
