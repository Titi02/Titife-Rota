/** Minimal typing for react-dom/server, used only by the component render smoke test. */
declare module 'react-dom/server' {
  import type { ReactElement } from 'react';
  export function renderToString(element: ReactElement): string;
}
