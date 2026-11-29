"use client";

import { useEffect, useState } from "react";
import { Check, Copy, Link2 } from "lucide-react";
import { Button, type ButtonProps } from "@/components/ui/button";

async function writeClipboard(text: string) {
  if (navigator.clipboard && window.isSecureContext) {
    await navigator.clipboard.writeText(text);
    return;
  }
  // Fallback for plain-http LAN deployments where the async clipboard API is unavailable.
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);
  textarea.select();
  const ok = document.execCommand("copy");
  textarea.remove();
  if (!ok) throw new Error("Copy failed");
}

function useCopyState() {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");

  useEffect(() => {
    if (state === "idle") return;
    const timer = window.setTimeout(() => setState("idle"), 2200);
    return () => window.clearTimeout(timer);
  }, [state]);

  async function trigger(getText: () => string) {
    try {
      await writeClipboard(getText());
      setState("copied");
    } catch {
      setState("failed");
    }
  }

  return { state, trigger };
}

/**
 * Copies a URL (default: the current page URL, read at click time so that
 * history.replaceState updates are included).
 */
export function CopyLinkButton({
  value,
  label = "Copy link",
  variant = "outline",
  size = "sm",
  className,
}: {
  value?: string;
  label?: string;
  variant?: ButtonProps["variant"];
  size?: ButtonProps["size"];
  className?: string;
}) {
  const { state, trigger } = useCopyState();

  return (
    <>
      <Button
        type="button"
        variant={variant}
        size={size}
        className={className}
        onClick={() => void trigger(() => (value ? new URL(value, window.location.origin).toString() : window.location.href))}
      >
        {state === "copied" ? <Check size={14} aria-hidden /> : <Link2 size={14} aria-hidden />}
        {state === "copied" ? "Copied" : state === "failed" ? "Copy failed" : label}
      </Button>
      <span role="status" className="sr-only">
        {state === "copied" ? "Link copied to clipboard" : state === "failed" ? "Could not copy the link" : ""}
      </span>
    </>
  );
}

/** Copies an arbitrary text snippet (such as an ISM control citation) to the clipboard. */
export function CopyTextButton({
  text,
  label = "Copy citation",
  copiedAnnouncement = "Citation copied to clipboard",
  ariaLabel,
  variant = "ghost",
  size = "sm",
  className,
}: {
  text: string;
  label?: string;
  copiedAnnouncement?: string;
  ariaLabel?: string;
  variant?: ButtonProps["variant"];
  size?: ButtonProps["size"];
  className?: string;
}) {
  const { state, trigger } = useCopyState();

  return (
    <>
      <Button
        type="button"
        variant={variant}
        size={size}
        className={className}
        aria-label={ariaLabel}
        onClick={() => void trigger(() => text)}
      >
        {state === "copied" ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
        {state === "copied" ? "Copied" : state === "failed" ? "Copy failed" : label}
      </Button>
      <span role="status" className="sr-only">
        {state === "copied" ? copiedAnnouncement : state === "failed" ? "Could not copy text" : ""}
      </span>
    </>
  );
}
