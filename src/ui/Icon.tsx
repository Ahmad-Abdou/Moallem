import React from 'react';

/** A Material Symbols glyph, as used throughout the Stitch design. */
export const Icon: React.FC<{ name: string; className?: string; title?: string }> = ({ name, className, title }) => (
  <span className={`material-symbols-outlined ms-icon${className ? ` ${className}` : ''}`} aria-hidden={title ? undefined : true} title={title}>
    {name}
  </span>
);
