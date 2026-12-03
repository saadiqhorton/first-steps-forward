// The shape `tailscale status --json` prints (ipn/ipnstate.Status), trimmed to the
// fields that matter plus the noise a real one carries. Peer is keyed by node key,
// DNSName ends with a dot, and TailscaleIPs lists the IPv4 address first.
export type Peer = { host: string; dns: string; ips: string[]; online: boolean; os?: string };

export function statusJson({ state = "Running", peers = [] as Peer[] }: { state?: string; peers?: Peer[] } = {}) {
  return {
    Version: "1.82.5-t0f3e1f1a2-g9d5f3b1b7",
    TUN: true,
    BackendState: state,
    HaveNodeKey: true,
    AuthURL: "",
    TailscaleIPs: ["100.101.102.1", "fd7a:115c:a1e0::1"],
    Self: {
      ID: "nSelf1CNTRL",
      PublicKey: "nodekey:self0000000000000000000000000000000000000000000000000000000000",
      HostName: "this-box",
      DNSName: "this-box.tail1234.ts.net.",
      OS: "linux",
      TailscaleIPs: ["100.101.102.1", "fd7a:115c:a1e0::1"],
      Online: true,
      Active: true,
    },
    Health: [],
    MagicDNSSuffix: "tail1234.ts.net",
    CurrentTailnet: { Name: "someone@example.com", MagicDNSSuffix: "tail1234.ts.net", MagicDNSEnabled: true },
    CertDomains: ["this-box.tail1234.ts.net"],
    Peer: Object.fromEntries(
      peers.map((p, i) => [
        `nodekey:${String(i).padStart(2, "0")}${"a".repeat(62)}`,
        {
          ID: `n${i}CNTRL`,
          HostName: p.host,
          DNSName: p.dns,
          OS: p.os ?? "linux",
          UserID: 1234,
          TailscaleIPs: p.ips,
          Relay: "sfo",
          RxBytes: 0,
          TxBytes: 0,
          Created: "2026-01-01T00:00:00Z",
          LastSeen: "2026-12-02T10:00:00Z",
          Online: p.online,
          ExitNode: false,
          ExitNodeOption: false,
          Active: p.online,
        },
      ]),
    ),
    User: { "1234": { ID: 1234, LoginName: "someone@example.com", DisplayName: "Someone" } },
  };
}
