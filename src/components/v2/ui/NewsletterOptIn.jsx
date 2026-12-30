import Checkbox from "@/components/v2/ui/Checkbox";
import { cn } from "@/lib/utils";

/**
 * The newsletter choice, wherever we ask for an email address: the guide
 * forms, booking and account sign-up.
 *
 * Always starts unticked, and what the visitor came for never depends on it:
 * Nigeria's data protection rules (GAID 2025, articles 17 and 18) want a clear
 * yes before marketing, and no penalty for saying no. The wording covers what
 * the salon plans to send later, Mariam's own videos and classes included, so
 * nobody has to be asked twice. If it changes, change what is sent to match.
 */
export default function NewsletterOptIn({
  checked,
  onChange,
  note = "Unsubscribe any time.",
  dark = false,
  className,
}) {
  const soft = dark ? "text-white/70" : "text-ink-soft";
  return (
    <div className={className}>
      <Checkbox
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="cursor-pointer !items-start py-1"
        label={
          <span className={cn("block text-v2-body-sm leading-[1.5]", dark ? "text-white" : "text-ink")}>
            Email me hair tips, news and offers from Flourish Roots and our
            founder, Mariam.
          </span>
        }
      />
      {/* Lined up with the words above it, past the box. */}
      <p className={cn("mt-1 pl-8 text-v2-body-sm", soft)}>{note}</p>
    </div>
  );
}
