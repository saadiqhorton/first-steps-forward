import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { copyText } from "@/lib/ade/clipboard";
import {
  DEVICES_QUERY_KEY,
  HELLO_QUERY_KEY,
  getDevices,
  getHello,
  removeDevice,
  type PairedDevice,
} from "@/lib/ade/devicesApi";
import type { RequestError } from "@/lib/ade/api";
import { askConfirm } from "@/lib/ade/userNotices";

const COPIED_MS = 2000;

const GHOST_BUTTON =
  "btn-xs rounded-[var(--radius-control)] text-muted-foreground hover:bg-surface-muted hover:text-foreground";

/** First 8 groups of 4 hex characters, whatever separators the server used. */
function shortFingerprint(fingerprint: string): string {
  const hex = fingerprint.replace(/[^0-9a-fA-F]/g, "").toLowerCase();
  const groups = hex.match(/.{1,4}/g) ?? [];
  const shown = groups.slice(0, 8).join(" ");
  return groups.length > 8 ? `${shown} …` : shown;
}

function relativeTime(iso: string, now = Date.now()): string {
  const then = Date.parse(iso);
  if (Number.isNaN(then)) return "unknown";
  const seconds = Math.round((then - now) / 1000);
  if (Math.abs(seconds) < 60) return "just now";
  const formatter = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
  const units: [Intl.RelativeTimeFormatUnit, number][] = [
    ["day", 86400],
    ["hour", 3600],
    ["minute", 60],
  ];
  for (const [unit, size] of units) {
    if (Math.abs(seconds) >= size) return formatter.format(Math.round(seconds / size), unit);
  }
  return "just now";
}

function pairedDate(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? "unknown"
    : date.toLocaleDateString("en", { year: "numeric", month: "short", day: "numeric" });
}

function messageOf(cause: unknown, fallback: string) {
  return cause instanceof Error ? cause.message : fallback;
}

export function DevicesSection() {
  const client = useQueryClient();
  const [actionError, setActionError] = useState("");
  const [copied, setCopied] = useState<"" | "fingerprint" | "command" | "failed">("");

  const hello = useQuery({ queryKey: HELLO_QUERY_KEY, queryFn: getHello });
  const devices = useQuery({
    queryKey: DEVICES_QUERY_KEY,
    queryFn: getDevices,
    retry: false,
  });
  const remove = useMutation({
    mutationFn: removeDevice,
    onSuccess: () => {
      setActionError("");
      void client.invalidateQueries({ queryKey: DEVICES_QUERY_KEY });
    },
    onError: (cause) => {
      setActionError(messageOf(cause, "Could not remove this device."));
      void client.invalidateQueries({ queryKey: DEVICES_QUERY_KEY });
    },
  });

  const confirmRemove = async (device: PairedDevice) => {
    const confirmed = await askConfirm({
      title: `Remove ${device.name}?`,
      description: device.current
        ? "This is the device you're using. It will be disconnected and need the ADE password again."
        : "It will need the ADE password to connect again.",
      confirmLabel: "Remove",
    });
    if (confirmed) remove.mutate(device.id);
  };

  // "Copied" is a moment, not a state: it clears itself so the button reads "Copy" again.
  useEffect(() => {
    if (copied !== "fingerprint" && copied !== "command") return;
    const timer = window.setTimeout(() => setCopied(""), COPIED_MS);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const copy = async (text: string, kind: "fingerprint" | "command") => {
    setCopied((await copyText(text)) ? kind : "failed");
  };

  const info = hello.data;
  const forbidden = (devices.error as RequestError | null)?.status === 403;

  return (
    <>
      <div className="label-section mb-2 mt-6">Devices</div>
      <section className="card-panel divide-y divide-border" aria-label="Devices">
        <div className="px-4 py-3">
          {hello.error ? (
            <p role="alert" className="text-xs leading-5 text-danger">
              {messageOf(hello.error, "Could not load the ADE password status.")}
            </p>
          ) : info?.pairing ? (
            <p className="text-sm leading-5">
              ADE password is on. ADE Desktop asks for it once per device.
            </p>
          ) : info ? (
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <p className="text-sm leading-5">
                No ADE password yet. Run <code className="font-mono text-xs">ade password</code> on
                this computer to let ADE Desktop pair.
              </p>
              <button
                type="button"
                className={GHOST_BUTTON}
                onClick={() => void copy("ade password", "command")}
              >
                {copied === "command" ? "Copied" : "Copy command"}
              </button>
            </div>
          ) : (
            <p className="text-xs leading-5 text-muted-foreground">Checking the ADE password...</p>
          )}
          {info?.tls && info.fingerprint ? (
            <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="text-xs leading-5 text-muted-foreground">
                Certificate fingerprint
              </span>
              <code className="font-mono text-xs leading-5" data-testid="fingerprint">
                {shortFingerprint(info.fingerprint)}
              </code>
              <button
                type="button"
                className={GHOST_BUTTON}
                onClick={() => void copy(info.fingerprint ?? "", "fingerprint")}
              >
                {copied === "fingerprint" ? "Copied" : "Copy full fingerprint"}
              </button>
            </div>
          ) : null}
          <span className="sr-only" role="status" aria-live="polite" data-testid="copy-status">
            {copied === "fingerprint"
              ? "Fingerprint copied"
              : copied === "command"
                ? "Command copied"
                : ""}
          </span>
          {copied === "failed" ? (
            <p role="alert" className="mt-2 text-xs leading-5 text-danger">
              Your browser did not allow copying. Select the text and copy it by hand.
            </p>
          ) : null}
        </div>

        {forbidden ? (
          <p className="px-4 py-3 text-xs leading-5 text-muted-foreground">
            Devices can be managed from this computer or a paired device.
          </p>
        ) : devices.error ? (
          <p role="alert" className="px-4 py-3 text-xs leading-5 text-danger">
            {messageOf(devices.error, "Could not load paired devices.")}
          </p>
        ) : devices.data && devices.data.length === 0 ? (
          <p className="px-4 py-3 text-xs leading-5 text-muted-foreground">No paired devices.</p>
        ) : devices.data ? (
          <ul className="divide-y divide-border" aria-label="Paired devices">
            {devices.data.map((device) => (
              <li
                key={device.id}
                data-device={device.id}
                className="flex items-center justify-between gap-4 px-4 py-3"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="truncate text-sm font-medium">{device.name}</span>
                    {device.current ? (
                      <span className="text-xs leading-5 text-muted-foreground">This device</span>
                    ) : null}
                  </div>
                  <div className="text-xs leading-5 text-muted-foreground">
                    Paired {pairedDate(device.createdAt)} · Last seen{" "}
                    {relativeTime(device.lastSeenAt)}
                  </div>
                </div>
                <button
                  type="button"
                  className={`${GHOST_BUTTON} shrink-0`}
                  aria-label={`Remove ${device.name}`}
                  disabled={remove.isPending}
                  onClick={() => void confirmRemove(device)}
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="px-4 py-3 text-xs leading-5 text-muted-foreground">Loading devices...</p>
        )}
      </section>
      {actionError ? (
        <p role="alert" className="mt-2 text-xs text-danger">
          {actionError}
        </p>
      ) : null}
    </>
  );
}
