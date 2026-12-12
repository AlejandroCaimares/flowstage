import Script from 'next/script';

export default function Layout({ children }) {
  const bridge = process.env.NEXT_PUBLIC_FLOWSTAGE_BRIDGE || 'http://localhost:4401/__fs/bridge.js';
  return <html lang="en"><body><Script src={bridge} strategy="beforeInteractive" />{children}</body></html>;
}
