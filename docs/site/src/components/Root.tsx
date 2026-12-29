import '@fontsource-variable/inter';
import '@fontsource-variable/inter-tight';
import '@fontsource-variable/jetbrains-mono';
import '@/app/global.css';
import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { NAME, PITCH, SITE } from '@/lib/layout';
import { Provider } from './Provider';

export const metadata: Metadata = {
  metadataBase: new URL(SITE),
  title: { default: `${NAME}: autonomous black-box AI pentester`, template: `%s | ${NAME}` },
  description: PITCH,
  icons: '/favicon.svg',
  openGraph: { siteName: NAME, images: '/brand/logo.png' },
};

export function Root({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body className="flex min-h-screen flex-col">
        <Provider>{children}</Provider>
      </body>
    </html>
  );
}
