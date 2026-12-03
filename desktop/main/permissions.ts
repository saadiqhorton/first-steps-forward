// Which permissions a page gets. Pure (no Electron import) so the rules are unit-tested.
import { sameOrigin } from "../shared/address.ts";

/** What the page asked to capture, as Electron reports it. */
export type MediaRequest = {
  permission: string;
  /** `details.mediaTypes` on a request; `[details.mediaType]` on a check. */
  mediaTypes: readonly string[] | undefined;
  requestingUrl: string | undefined;
  isMainFrame: boolean | undefined;
};

/**
 * The microphone, for the server's own page only: the `media` permission, audio and nothing
 * else (a request for video, or for an unknown kind of media, is refused), asked by the main
 * frame, whose URL is on the origin this session belongs to.
 */
export function mediaAllowed(request: MediaRequest, serverOrigin: string | undefined): boolean {
  if (request.permission !== "media" || !serverOrigin) return false;
  if (request.isMainFrame !== true) return false;
  const types = request.mediaTypes ?? [];
  if (types.length === 0 || !types.every((type) => type === "audio")) return false;
  return !!request.requestingUrl && sameOrigin(request.requestingUrl, serverOrigin);
}

export type HardenOptions = {
  /** The one origin whose page may use the microphone, read at each request (a server can move to https). Without it the microphone is always denied. */
  origin?: () => string | undefined;
  /** Asks the operating system for microphone access (macOS prompts on first use). */
  micAccess?: () => Promise<boolean>;
};

/** The parts of Electron's Session that the permission rules install into. */
export type PermissionSession = {
  setPermissionRequestHandler(handler: (wc: unknown, permission: string, callback: (granted: boolean) => void, details: unknown) => void): void;
  setPermissionCheckHandler(handler: (wc: unknown, permission: string, requestingOrigin: string, details: unknown) => boolean): void;
};

export function installPermissionRules(
  ses: PermissionSession,
  allowed: ReadonlySet<string>,
  options: HardenOptions & { micAccess: () => Promise<boolean> },
): void {
  ses.setPermissionRequestHandler((_wc, permission, callback, details) => {
    if (permission === "media") {
      const media = details as { mediaTypes?: string[]; requestingUrl?: string; isMainFrame?: boolean };
      const request = { permission, mediaTypes: media.mediaTypes, requestingUrl: media.requestingUrl, isMainFrame: media.isMainFrame };
      if (!mediaAllowed(request, options.origin?.())) return callback(false);
      options.micAccess().then(callback, () => callback(false));
      return;
    }
    callback(allowed.has(permission));
  });
  ses.setPermissionCheckHandler((_wc, permission, requestingOrigin, details) => {
    if (permission === "media") {
      const media = details as { mediaType?: string; requestingUrl?: string; isMainFrame?: boolean };
      return mediaAllowed(
        {
          permission,
          mediaTypes: media.mediaType ? [media.mediaType] : undefined,
          requestingUrl: media.requestingUrl ?? requestingOrigin,
          isMainFrame: media.isMainFrame,
        },
        options.origin?.(),
      );
    }
    return allowed.has(permission);
  });
}
