import React from 'react';

export type StarExpression = 'hello' | 'thinking' | 'done';

interface StarCharacterProps {
  expression?: StarExpression;
  size?: number;
  className?: string;
  label?: string;
}

/**
 * Original inline SVG five-point star companion in star yellow (#FFC83D)
 * outlined in ink (#1F2A44), with three calm expressions (D2).
 */
export const StarCharacter: React.FC<StarCharacterProps> = ({
  expression = 'hello',
  size = 44,
  className = '',
  label,
}) => {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      {/* Rounded five-point star body */}
      <path
        d="M32 5.5C33.6 5.5 35.0 6.4 35.7 7.9L41.4 19.6L54.3 21.4C56.0 21.6 57.2 22.8 57.6 24.4C58.0 26.0 57.4 27.6 56.2 28.6L46.8 37.6L49.1 50.4C49.4 52.0 48.7 53.7 47.4 54.6C46.0 55.6 44.3 55.7 42.8 54.9L32 49.0L21.2 54.9C19.7 55.7 18.0 55.6 16.6 54.6C15.3 53.7 14.6 52.0 14.9 50.4L17.2 37.6L7.8 28.6C6.6 27.6 6.0 26.0 6.4 24.4C6.8 22.8 8.0 21.6 9.7 21.4L22.6 19.6L28.3 7.9C29.0 6.4 30.4 5.5 32 5.5Z"
        fill="var(--color-star-yellow)"
        stroke="var(--color-ink)"
        strokeWidth="2.8"
        strokeLinejoin="round"
      />

      {expression === 'hello' && (
        <>
          {/* Warm open eyes */}
          <circle cx="25.5" cy="30" r="2.5" fill="var(--color-ink)" />
          <circle cx="38.5" cy="30" r="2.5" fill="var(--color-ink)" />
          {/* Friendly open smile */}
          <path
            d="M25.5 36.5C27.4 39.6 30.0 40.6 32 40.6C34.0 40.6 36.6 39.6 38.5 36.5"
            stroke="var(--color-ink)"
            strokeWidth="2.6"
            strokeLinecap="round"
          />
        </>
      )}

      {expression === 'thinking' && (
        <>
          {/* Eyes looking gently up-right */}
          <circle cx="26.5" cy="29" r="2.3" fill="var(--color-ink)" />
          <circle cx="39.5" cy="29" r="2.3" fill="var(--color-ink)" />
          {/* Calm steady thinking mouth */}
          <path
            d="M28.5 37.5C30.2 36.8 33.8 36.8 35.5 37.5"
            stroke="var(--color-ink)"
            strokeWidth="2.5"
            strokeLinecap="round"
          />
          {/* Small steady thought dot near upper right */}
          <circle cx="52.5" cy="11.5" r="2.2" fill="var(--color-ink)" />
          <circle cx="57.5" cy="7.5" r="1.4" fill="var(--color-ink)" />
        </>
      )}

      {expression === 'done' && (
        <>
          {/* Quiet happy curved eyes */}
          <path
            d="M22.8 30.5C24.0 28.4 26.8 28.4 28.0 30.5"
            stroke="var(--color-ink)"
            strokeWidth="2.5"
            strokeLinecap="round"
          />
          <path
            d="M36.0 30.5C37.2 28.4 40.0 28.4 41.2 30.5"
            stroke="var(--color-ink)"
            strokeWidth="2.5"
            strokeLinecap="round"
          />
          {/* Quiet reassuring smile */}
          <path
            d="M26.5 37.0C28.2 39.2 30.2 39.9 32 39.9C33.8 39.9 35.8 39.2 37.5 37.0"
            stroke="var(--color-ink)"
            strokeWidth="2.5"
            strokeLinecap="round"
          />
        </>
      )}
    </svg>
  );
};
