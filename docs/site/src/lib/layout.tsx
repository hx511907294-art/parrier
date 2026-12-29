import type { BaseLayoutProps } from 'fumadocs-ui/layouts/shared';

export const NAME = 'Parrier';
export const REPO = 'https://github.com/ichioda/parrier';
export const SITE = 'https://parrier.udp.re';
export const PITCH = 'An autonomous black-box pentester that only reports what it can prove.';

export function baseOptions(): BaseLayoutProps {
  return {
    githubUrl: REPO,
    nav: {
      url: '/',
      title: (
        <span className="wordmark">
          {/* The mark has a light and a dark version; CSS shows the one that fits the theme. */}
          <img src="/mark-dark.svg" alt="" width={26} height={23} className="mark-on-dark" />
          <img src="/mark-light.svg" alt="" width={26} height={23} className="mark-on-light" />
          parrier
        </span>
      ),
    },
  };
}
