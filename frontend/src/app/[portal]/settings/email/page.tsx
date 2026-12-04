"use client";

import { PageHeader } from "@/components/layout/PageHeader";
import { RequireCap } from "@/components/common/RequireCap";
import { MailboxesCard } from "@/components/settings/MailboxesCard";
import { useWorkspace } from "@/hooks/useWorkspace";

function EmailSettingsView({ workspaceId }: { workspaceId: string }) {
  const { workspaceName } = useWorkspace();
  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Settings"
        title="Email"
        description={`Connect the mailboxes the ${workspaceName ?? "current"} workspace sends outreach from. Each workspace has its own mailboxes.`}
      />
      <MailboxesCard workspaceId={workspaceId} />
    </div>
  );
}

export default function EmailSettingsPage() {
  return <RequireCap anyOf={["manage_mailboxes"]}>{(workspaceId) => <EmailSettingsView workspaceId={workspaceId} />}</RequireCap>;
}
