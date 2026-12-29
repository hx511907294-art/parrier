import { loader } from 'fumadocs-core/source';
import { metaSchema, pageSchema } from 'fumadocs-core/source/schema';
import { defineDocs } from 'fumadocs-mdx/macro';

// Extra frontmatter, set by scripts/sync-docs.mjs: `nav` is a shorter sidebar
// label for a long title, `source` the file under docs/ a page is generated from.
const text = pageSchema.shape.title;
const docs = defineDocs({
  dir: 'content/docs',
  docs: { schema: pageSchema.extend({ nav: text, source: text }) },
  meta: { schema: metaSchema },
});

export const source = loader(docs.toFumadocsSource(), {
  baseUrl: '/',
  pageTree: {
    transformers: [
      {
        file(node, path) {
          const file = path ? this.storage.read(path) : undefined;
          const nav = file?.format === 'page' ? file.data.nav : undefined;
          return nav ? { ...node, name: nav } : node;
        },
      },
    ],
  },
});
