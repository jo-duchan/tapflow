'use client';

import { useRef } from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogFooter,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';

// The procedure page, which is what this notice's reader needs. The old configuration anchor stays alive
// for dashboards already installed (docsAnchors.test.mjs LEGACY_URLS).
const DOCS_HTTPS_URL = 'https://www.tapflow.dev/operate/https#pick-a-method';

export function PerformanceModeNotice({
  open,
  onOpenChange,
  returnFocusTo,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Fallback focus target when closed without a connected prior focus target (e.g. auto-opened from `body`). */
  returnFocusTo?: () => HTMLElement | null;
}) {
  // Controlled dialog with no DialogTrigger: Radix has no triggerRef to restore focus to on close.
  const openerRef = useRef<HTMLElement | null>(null);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        size="md"
        onOpenAutoFocus={(event) => {
          // Radix fires this before moving focus into the dialog, so activeElement is still the opener.
          const active = document.activeElement;
          openerRef.current =
            active instanceof HTMLElement &&
            active !== document.body &&
            active !== document.documentElement &&
            !(event.currentTarget instanceof Node && event.currentTarget.contains(active))
              ? active
              : null;
        }}
        onCloseAutoFocus={(event) => {
          const opener = openerRef.current;
          openerRef.current = null;
          // Radix runs this a tick after the content unmounts. If the page focused another control in
          // that tick (e.g. it took the card away), that focus is newer than the opener: keep it.
          const active = document.activeElement;
          if (
            active instanceof HTMLElement &&
            active !== document.body &&
            active !== document.documentElement &&
            !(event.currentTarget instanceof Node && event.currentTarget.contains(active))
          ) {
            event.preventDefault();
            return;
          }
          if (opener?.isConnected) {
            opener.focus({ preventScroll: true });
            if (document.activeElement === opener) {
              event.preventDefault();
              return;
            }
          }
          const fallback = returnFocusTo?.();
          if (fallback?.isConnected && fallback !== opener) {
            fallback.focus({ preventScroll: true });
            if (document.activeElement === fallback) {
              event.preventDefault();
            }
          }
          // No further fallback: before join the card renders no focusable control, and
          // packages/dashboard/AGENTS.md forbids parking focus on a tabIndex=-1 non-control.
        }}
      >
        <DialogHeader>
          <DialogTitle>Streaming in Standard mode</DialogTitle>
          <DialogDescription className="space-y-3 pt-1">
            <span className="block">
              This screen is running in Standard mode. For a faster, smoother picture, switch to Smooth.
            </span>
            <span className="block">
              Smooth needs the relay served over HTTPS. If you didn&apos;t set up tapflow, ask whoever did.
            </span>
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => window.open(DOCS_HTTPS_URL, '_blank', 'noopener,noreferrer')}>
            How to enable
          </Button>
          <Button onClick={() => onOpenChange(false)}>Got it</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
