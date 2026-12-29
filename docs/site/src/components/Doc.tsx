import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { DocsBody, DocsDescription, DocsPage, DocsTitle, EditOnGitHub } from 'fumadocs-ui/layouts/docs/page';
import { REPO } from '@/lib/layout';
import { source } from '@/lib/source';
import { components } from './mdx';

export type Props = { params: Promise<{ slug: string[] }> };

export async function DocPage({ params }: Props) {
  const page = source.getPage((await params).slug);
  if (!page) notFound();
  const { body: Body, toc } = await page.data.load();
  // Generated pages name their source under docs/; edit that, not the page.
  const edit = `${REPO}/blob/main/${page.data.source ?? `docs/site/content/docs/${page.path}`}`;
  return (
    <DocsPage toc={toc}>
      <DocsTitle>{page.data.title}</DocsTitle>
      <DocsDescription className="mb-0">{page.data.description}</DocsDescription>
      <DocsBody>
        <Body components={components} />
      </DocsBody>
      <EditOnGitHub href={edit} />
    </DocsPage>
  );
}

export const docParams = () =>
  source.getPages().filter((page) => page.slugs.length).map((page) => ({ slug: page.slugs }));

export async function docMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const page = source.getPage(slug);
  if (!page) notFound();
  return { title: page.data.title, description: page.data.description, alternates: { canonical: `/${slug.join('/')}/` } };
}
