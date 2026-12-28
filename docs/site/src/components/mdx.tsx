import defaults from 'fumadocs-ui/mdx';
import { Tab, Tabs } from 'fumadocs-ui/components/tabs';
import type { MDXComponents } from 'mdx/types';
import type { ReactNode } from 'react';

// The pages write steps and file trees as plain Markdown lists, kept readable
// in source; these wrappers only style them (see global.css).
const Steps = ({ children }: { children: ReactNode }) => <div className="steps">{children}</div>;
const FileTree = ({ children }: { children: ReactNode }) => <div className="file-tree">{children}</div>;

export const components = {
  ...defaults,
  img: (props) => <img loading="lazy" {...props} />,
  FileTree,
  Steps,
  Tab,
  Tabs,
} satisfies MDXComponents;
