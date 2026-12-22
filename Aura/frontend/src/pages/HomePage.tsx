import * as React from 'react';
import { useAuraStore } from '../store/useAuraStore';

/**
 * The supplied editorial landing page is a self-contained interactive
 * document. Keeping it isolated preserves its canvas effects and prevents
 * its typography/layout rules from affecting the investigator application.
 */
export function HomePage() {
  const setRoute = useAuraStore((s) => s.setRoute);
  const landingFrame = React.useRef<HTMLIFrameElement>(null);

  React.useEffect(() => {
    const handleLandingMessage = (event: MessageEvent) => {
      if (
        event.origin !== window.location.origin ||
        event.source !== landingFrame.current?.contentWindow ||
        event.data?.source !== 'aura-trace-landing' ||
        event.data?.action !== 'navigate' ||
        event.data?.route !== 'dashboard'
      ) {
        return;
      }

      setRoute('dashboard');
    };

    window.addEventListener('message', handleLandingMessage);
    return () => window.removeEventListener('message', handleLandingMessage);
  }, [setRoute]);

  return (
    <main className="h-[100svh] min-h-[640px] w-full overflow-hidden bg-[#161616]">
      <iframe
        ref={landingFrame}
        title="AURA-TRACE — Multi-Modal Forensic Intelligence"
        src="/aura-trace-editorial-landing-page.html"
        className="block h-full w-full border-0"
      />
    </main>
  );
}
