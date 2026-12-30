import { IconX } from "@tabler/icons-react";
import type { FreeLimit } from "@/hooks/editor/useAIGeneration";

interface Props {
  freeLimit: FreeLimit;
  onOpenSettings: () => void;
  onDismiss: () => void;
}

function formatWait(seconds: number): string {
  if (seconds < 60) return "less than a minute";
  const minutes = Math.ceil(seconds / 60);
  if (minutes < 60) return `about ${minutes} minute${minutes === 1 ? "" : "s"}`;
  const hours = Math.round(minutes / 60);
  return `about ${hours} hour${hours === 1 ? "" : "s"}`;
}

export default function FreeLimitMessage({
  freeLimit: { retryAfterSeconds, isKeyRejected },
  onOpenSettings,
  onDismiss,
}: Props) {
  const wait =
    retryAfterSeconds === null
      ? "later"
      : `in ${formatWait(retryAfterSeconds)}`;

  return (
    <div
      role="alert"
      className="pointer-events-auto flex items-center gap-3 pl-4 pr-3 py-3 bg-white border border-border-subtle rounded-xl shadow-lg text-sm text-foreground"
    >
      <p>
        {isKeyRejected
          ? `Your API key was rejected and the free AI limit is reached. Check your key, or try again ${wait}.`
          : `Free AI limit reached. Add your own key, or try again ${wait}.`}
      </p>
      <button
        onClick={onOpenSettings}
        className="shrink-0 px-3 py-1.5 bg-primary text-white rounded-lg hover:bg-primary-hover transition-colors"
      >
        {isKeyRejected ? "Check your key" : "Add your key"}
      </button>
      <button
        onClick={onDismiss}
        className="shrink-0 text-placeholder hover:text-muted transition-colors"
        aria-label="Dismiss"
      >
        <IconX size={16} />
      </button>
    </div>
  );
}
