import React from 'react';
import { collectSourceUrls, earliestCheckedDate } from '../../shared/kbUtils';
import type { CheckedBlock, KnowledgeBase, Locale, Role, Text } from '../../shared/types';
import { SourceBadge } from '../cards/SourceBadge';

export interface ModelTextProps {
  value: Text | CheckedBlock;
  kb: KnowledgeBase;
  locale: Locale;
  role?: Role;
  className?: string;
}

function isCheckedBlock(value: Text | CheckedBlock): value is CheckedBlock {
  return 'sources' in value && 'text' in value;
}

/**
 * The single component allowed to render checked-lane or live-lane text from a model.
 * Resource segments are resolved strictly from KB records (Rule Zero Z4).
 * Sourced CheckedBlocks always attach a SourceBadge (Rule Zero Z2).
 */
export const ModelText: React.FC<ModelTextProps> = ({
  value,
  kb,
  locale,
  role = 'caregiver',
  className = '',
}) => {
  const textValue: Text = isCheckedBlock(value) ? value.text : value;
  const sources = isCheckedBlock(value) ? value.sources : [];

  const content = (
    <p className={`sm-prose m-0 text-base text-[var(--color-ink)] ${className}`.trim()} lang={locale}>
      {textValue.segments.map((seg, idx) => {
        if (seg.t === 'text') {
          return <React.Fragment key={idx}>{seg.v}</React.Fragment>;
        }
        const resource = kb.resources.find((r) => r.id === seg.id);
        return (
          <strong
            key={idx}
            lang="en"
            data-resource-token={seg.id}
            className="font-semibold text-[var(--color-ink)]"
          >
            {resource ? resource.name : seg.id}
          </strong>
        );
      })}
    </p>
  );

  if (sources.length === 0) {
    return (
      <div data-model-text="unsourced-free">
        {content}
      </div>
    );
  }

  return (
    <div
      data-model-text="checked"
      data-sources={sources.join(',')}
      className="rounded-2xl bg-[var(--color-starmate-bubble)] p-4 text-[var(--color-ink)]"
    >
      {content}
      <SourceBadge
        kb={kb}
        locale={locale}
        checkedOn={earliestCheckedDate(sources, kb)}
        urls={collectSourceUrls(sources, kb)}
        variant="checked"
        role={role}
      />
    </div>
  );
};
