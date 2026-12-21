"use client";

import { Suspense } from "react";
import { SupportInbox } from "@/components/support/SupportInbox";
import { platformSupport } from "@/lib/api/support";

/** Platform admin: messages from tenant admins, and the ones they forwarded. */
export default function PlatformInboxPage() {
  return (
    <Suspense>
      <SupportInbox
        api={platformSupport}
        showCompany
        description="Messages from tenant admins, and member messages they forwarded to you. People see your replies as “Insyder team”."
        empty="No open messages from any company."
      />
    </Suspense>
  );
}
