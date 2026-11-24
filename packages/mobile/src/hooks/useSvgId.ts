import { useId } from 'react';

/**
 * Unique, SVG-safe id for gradient/filter definitions.
 * On web every <svg> shares one document-level id namespace, so a fixed id such as
 * "ringStroke" collides when two screens are mounted and the gradient silently vanishes.
 */
export function useSvgId(prefix: string): string {
  return `${prefix}${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
}
