"use client";

import { useCallback, useMemo } from "react";
import { RequireCap } from "@/components/common/RequireCap";
import { SupportInbox } from "@/components/support/SupportInbox";
import { forwardTicket, workspaceSupport } from "@/lib/api/support";

function WorkspaceInbox({ workspaceId }: { workspaceId: string }) {
  const api = useMemo(() => workspaceSupport(workspaceId), [workspaceId]);
  const forward = useCallback((id: string) => forwardTicket(workspaceId, id), [workspaceId]);
  return (
    <SupportInbox
      api={api}
      onForward={forward}
      description="Messages and password requests from members of this workspace. Forward anything you can't solve to the Insyder team."
      empty="No open messages. When a member uses Contact, it appears here."
    />
  );
}

/** Tenant admin: messages members sent with "Contact". */
export default function InboxPage() {
  return (
    <RequireCap cap="manage_membership">
      {(workspaceId) => <WorkspaceInbox key={workspaceId} workspaceId={workspaceId} />}
    </RequireCap>
  );
}
