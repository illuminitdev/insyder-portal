import { Mail } from "lucide-react";

/* Provider marks, shown only to identify which mail service a mailbox uses. */

function GoogleMark({ size }: { size: number }) {
  return (
    <svg role="img" aria-label="Google" viewBox="0 0 24 24" width={size} height={size}>
      <path fill="#4285F4" d="M23.52 12.27c0-.82-.07-1.6-.2-2.36H12v4.47h6.47a5.53 5.53 0 0 1-2.4 3.63v3h3.88c2.27-2.09 3.57-5.17 3.57-8.74z" />
      <path fill="#34A853" d="M12 24c3.24 0 5.96-1.07 7.95-2.9l-3.88-3c-1.08.72-2.45 1.15-4.07 1.15-3.13 0-5.78-2.11-6.73-4.95H1.27v3.1A12 12 0 0 0 12 24z" />
      <path fill="#FBBC05" d="M5.27 14.3a7.2 7.2 0 0 1 0-4.6V6.6h-4a12 12 0 0 0 0 10.8l4-3.1z" />
      <path fill="#EA4335" d="M12 4.75c1.76 0 3.35.6 4.6 1.8l3.44-3.44A11.97 11.97 0 0 0 12 0 12 12 0 0 0 1.27 6.6l4 3.1C6.22 6.86 8.87 4.75 12 4.75z" />
    </svg>
  );
}

function MicrosoftMark({ size }: { size: number }) {
  return (
    <svg role="img" aria-label="Microsoft" viewBox="0 0 24 24" width={size} height={size}>
      <path fill="#F25022" d="M1 1h10.5v10.5H1z" />
      <path fill="#7FBA00" d="M12.5 1H23v10.5H12.5z" />
      <path fill="#00A4EF" d="M1 12.5h10.5V23H1z" />
      <path fill="#FFB900" d="M12.5 12.5H23V23H12.5z" />
    </svg>
  );
}

/** A mail provider's mark on a soft tile; SMTP gets a mail icon. */
export function MailProviderLogo({ provider, size = 22, tile = 40 }: { provider: string; size?: number; tile?: number }) {
  return (
    <span
      className="flex shrink-0 items-center justify-center rounded-[10px] border border-[var(--line)] bg-white text-[var(--muted)]"
      style={{ width: tile, height: tile }}
    >
      {provider === "google" ? (
        <GoogleMark size={size} />
      ) : provider === "microsoft" ? (
        <MicrosoftMark size={size - 2} />
      ) : (
        <Mail size={size - 2} aria-label="SMTP" />
      )}
    </span>
  );
}
