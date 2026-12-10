import { ChevronDown, Mic } from "lucide-react";
import type { ReactNode } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { downloadPercent, formatMegabytes } from "@/lib/ade/dictation/desktopRecognition.mjs";
import type { Dictation } from "@/lib/ade/dictation/useDictation";

const DEFAULT_MIC = "default";
const chevronClass =
  "grid h-9 w-7 shrink-0 place-items-center rounded-md bg-transparent text-muted-foreground transition-colors hover:bg-foreground/[0.06] hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary  aria-expanded:bg-foreground/[0.06] motion-reduce:transition-none";
const listeningClass =
  "relative grid size-9 shrink-0 place-items-center rounded-md bg-primary/15 text-primary transition-colors focus-visible:outline-2 focus-visible:outline-primary motion-reduce:transition-none";

/** Mic toggle plus a microphone picker for the composer's tool group. */
export function DictationControl({
  dictation,
  disabled,
  buttonClass,
  onToggle,
}: {
  dictation: Dictation;
  disabled: boolean;
  buttonClass: string;
  onToggle: () => void;
}) {
  const { active, support } = dictation;
  const label = active ? "Stop dictation" : "Start dictation";
  return (
    <div className="flex shrink-0 items-center">
      <button
        type="button"
        onClick={onToggle}
        disabled={disabled && !active}
        aria-pressed={active}
        aria-label={label}
        title={label}
        className={active ? listeningClass : `relative ${buttonClass}`}
      >
        <Mic className="size-4" strokeWidth={1.5} aria-hidden />
        {active ? (
          <span
            className="absolute top-1.5 right-1.5 size-1.5 animate-pulse-soft rounded-full bg-primary"
            aria-hidden
          />
        ) : null}
      </button>
      {support?.ok ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              disabled={active}
              aria-label="Choose microphone"
              title="Choose microphone"
              className={chevronClass}
            >
              <ChevronDown className="size-3.5" strokeWidth={1.5} aria-hidden />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-64 max-w-[calc(100vw-2rem)]">
            <DropdownMenuLabel className="text-xs text-muted-foreground">
              Microphone
            </DropdownMenuLabel>
            <DropdownMenuRadioGroup
              value={dictation.selectedMic || DEFAULT_MIC}
              onValueChange={(value) => dictation.selectMic(value === DEFAULT_MIC ? "" : value)}
            >
              <DropdownMenuRadioItem value={DEFAULT_MIC}>System default</DropdownMenuRadioItem>
              {dictation.canPickMic
                ? dictation.mics.map((mic) => (
                    <DropdownMenuRadioItem key={mic.id} value={mic.id}>
                      <span className="min-w-0 truncate">{mic.label}</span>
                    </DropdownMenuRadioItem>
                  ))
                : null}
            </DropdownMenuRadioGroup>
            {dictation.savedMicMissing ? (
              <p className="px-2 py-1.5 text-xs leading-5 text-muted-foreground">
                Your saved microphone isn't connected. Dictation uses the system default until it's
                back.
              </p>
            ) : null}
            {!dictation.canPickMic ? (
              <>
                {dictation.mics.length && !dictation.labelsHidden ? (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuLabel className="text-xs text-muted-foreground">
                      Connected
                    </DropdownMenuLabel>
                    {dictation.mics.map((mic) => (
                      <p
                        key={mic.id}
                        className="truncate px-2 py-1 text-xs leading-5 text-muted-foreground"
                      >
                        {mic.label}
                      </p>
                    ))}
                  </>
                ) : null}
                <p className="px-2 py-1.5 text-xs leading-5 text-muted-foreground">
                  Here the browser dictates from the device's current microphone. Switch it in this
                  device's sound or Bluetooth settings.
                </p>
              </>
            ) : null}
            {dictation.labelsHidden ? (
              <>
                <DropdownMenuSeparator />
                <p className="px-2 py-1.5 text-xs leading-5 text-muted-foreground">
                  Allow microphone access to see mic names.
                </p>
                <DropdownMenuItem
                  onSelect={(event) => {
                    event.preventDefault();
                    void dictation.requestMicAccess();
                  }}
                >
                  Allow microphone access
                </DropdownMenuItem>
              </>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </div>
  );
}

/**
 * ADE Desktop only: asks before downloading the on-device speech model the first time dictation
 * is used, shows its size and progress, and says plainly when it can't run. Renders nothing in a
 * browser, where the browser's own speech service does the work.
 */
export function DictationSpeechPrompt({
  dictation,
  onStart,
}: {
  dictation: Dictation;
  onStart: () => void;
}) {
  const speech = dictation.speech;
  const status = speech?.status;
  if (!speech || !speech.promptOpen || !status) return null;
  const close = (
    <button type="button" onClick={speech.dismiss} className="btn-quiet btn-sm">
      {status.state === "absent" ? "Not now" : "Close"}
    </button>
  );
  let body: ReactNode;
  let actions: ReactNode;
  switch (status.state) {
    case "checking":
      body = <p>Checking for the speech model…</p>;
      actions = close;
      break;
    case "unavailable":
      body = <p className="text-danger">{status.message}</p>;
      actions = close;
      break;
    case "absent":
      body = (
        <>
          <p className="font-medium text-foreground">Dictation needs a speech model</p>
          <p>
            ADE Desktop turns your voice into text on this computer, so audio never leaves it. It
            needs a one-time download of the {status.modelName.toLowerCase()} (
            {formatMegabytes(status.sizeBytes)}, {status.license} licence).
          </p>
        </>
      );
      actions = (
        <>
          <button type="button" onClick={() => void speech.download()} className="btn-amber btn-sm">
            Download {formatMegabytes(status.sizeBytes)}
          </button>
          {close}
        </>
      );
      break;
    case "downloading": {
      const percent = downloadPercent(status.receivedBytes, status.sizeBytes);
      body = (
        <>
          <p>
            Downloading the {status.modelName.toLowerCase()}…{" "}
            {formatMegabytes(status.receivedBytes)} of {formatMegabytes(status.sizeBytes)}
          </p>
          <div
            role="progressbar"
            aria-label="Speech model download"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent}
            className="mt-2 h-1 w-full overflow-hidden rounded-full bg-foreground/10"
          >
            <div className="h-full bg-primary" style={{ width: `${percent}%` }} />
          </div>
        </>
      );
      actions = (
        <button type="button" onClick={speech.cancel} className="btn-quiet btn-sm">
          Cancel
        </button>
      );
      break;
    }
    case "error":
      body = (
        <>
          <p className="font-medium text-foreground">The speech model didn't download</p>
          <p className="text-danger">{status.message}</p>
        </>
      );
      actions = (
        <>
          <button type="button" onClick={() => void speech.download()} className="btn-amber btn-sm">
            Try again
          </button>
          {close}
        </>
      );
      break;
    case "ready":
      body = <p>The speech model is ready.</p>;
      actions = (
        <>
          <button
            type="button"
            onClick={() => {
              speech.dismiss();
              onStart();
            }}
            className="btn-amber btn-sm"
          >
            Start dictation
          </button>
          {close}
        </>
      );
      break;
  }
  return (
    <div
      role="group"
      aria-label="Dictation speech model"
      className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-border px-4 py-2 text-xs leading-5 text-muted-foreground"
    >
      <div role="status" className="min-w-0 flex-1 basis-64">
        {body}
        {speech.note ? <p className="text-danger">{speech.note}</p> : null}
      </div>
      <div className="flex shrink-0 items-center gap-2">{actions}</div>
    </div>
  );
}
