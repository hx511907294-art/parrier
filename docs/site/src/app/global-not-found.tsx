import Link from 'next/link';
import { Root } from '@/components/Root';

export const metadata = { title: 'Page not found | Parrier', icons: '/favicon.svg' };

export default () => (
  <Root>
    <main className="m-auto p-8 text-center">
      <img src="/mascot.webp" alt="" width={1100} height={1380} className="mx-auto mb-8 h-auto w-64" />
      <h1 className="text-4xl font-bold">Page not found</h1>
      <p className="mt-3 text-fd-muted-foreground">
        She looked. Nothing here. The address may be wrong, or the page has moved.
      </p>
      <Link href="/" className="mt-6 inline-block font-semibold text-fd-primary underline underline-offset-4">
        Go to the home page
      </Link>
    </main>
  </Root>
);
