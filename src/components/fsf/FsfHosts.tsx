import { type ReactNode } from "react";
import { NoticeDialogHost } from "@/components/fsf/NoticeDialog";
import { TokenGate } from "@/components/fsf/TokenGate";
import { useFsf, useFsfState } from "@/lib/fsf/store";

/** Shows TokenGate when the local service requires auth; otherwise renders children. */
export function FsfGate({ children }: { children: ReactNode }) {
  const authRequired = useFsfState((state) => state.authRequired);
  const { refresh } = useFsf();
  if (authRequired) return <TokenGate onUnlocked={() => refresh()} />;
  return children;
}

/** Auth gate + notice dialogs; mount inside FsfProvider. */
export function FsfHosts({ children }: { children: ReactNode }) {
  return (
    <>
      <FsfGate>{children}</FsfGate>
      <NoticeDialogHost />
    </>
  );
}
