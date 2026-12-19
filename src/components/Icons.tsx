import React from 'react';

interface IconProps {
  size?: number;
  className?: string;
}

const baseProps = (size: number, className: string) => ({
  width: size,
  height: size,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.9,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  className,
  'aria-hidden': true as const,
});

export const CheckShieldIcon: React.FC<IconProps> = ({ size = 18, className = '' }) => (
  <svg {...baseProps(size, className)}>
    <path d="M12 3l7 3v5.5c0 4.5-3 7.9-7 9.5-4-1.6-7-5-7-9.5V6l7-3z" />
    <path d="M9 12.2l2 2 4.2-4.2" />
  </svg>
);

export const PracticeIdeaIcon: React.FC<IconProps> = ({ size = 18, className = '' }) => (
  <svg {...baseProps(size, className)}>
    <path d="M9 18h6" />
    <path d="M10 21h4" />
    <path d="M12 3a6 6 0 0 0-3.8 10.6c.7.6 1.1 1.4 1.3 2.4h5c.2-1 .6-1.8 1.3-2.4A6 6 0 0 0 12 3z" />
  </svg>
);

export const PhoneIcon: React.FC<IconProps> = ({ size = 18, className = '' }) => (
  <svg {...baseProps(size, className)}>
    <path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z" />
  </svg>
);

export const MessageIcon: React.FC<IconProps> = ({ size = 18, className = '' }) => (
  <svg {...baseProps(size, className)}>
    <path d="M4 5h16a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H8l-5 3V7a2 2 0 0 1 2-2z" />
    <path d="M8 10h8" />
    <path d="M8 14h5" />
  </svg>
);

export const MailIcon: React.FC<IconProps> = ({ size = 18, className = '' }) => (
  <svg {...baseProps(size, className)}>
    <rect x="3" y="5" width="18" height="14" rx="2" />
    <path d="M3 7l9 6 9-6" />
  </svg>
);

export const GlobeIcon: React.FC<IconProps> = ({ size = 18, className = '' }) => (
  <svg {...baseProps(size, className)}>
    <circle cx="12" cy="12" r="9" />
    <path d="M3.6 9h16.8" />
    <path d="M3.6 15h16.8" />
    <path d="M12 3a13 13 0 0 0 0 18" />
    <path d="M12 3a13 13 0 0 1 0 18" />
  </svg>
);

export const MapPinIcon: React.FC<IconProps> = ({ size = 18, className = '' }) => (
  <svg {...baseProps(size, className)}>
    <path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 1 1 13 0c0 5.4-6.5 11-6.5 11z" />
    <circle cx="12" cy="10" r="2.4" />
  </svg>
);

export const DirectionsIcon: React.FC<IconProps> = ({ size = 18, className = '' }) => (
  <svg {...baseProps(size, className)}>
    <path d="M12 3l9 9-9 9-9-9 9-9z" />
    <path d="M9.5 14.5v-3a1 1 0 0 1 1-1h4" />
    <path d="M13 8.5l2 2-2 2" />
  </svg>
);

export const ExternalLinkIcon: React.FC<IconProps> = ({ size = 15, className = '' }) => (
  <svg {...baseProps(size, className)}>
    <path d="M14 5h5v5" />
    <path d="M10 14L19 5" />
    <path d="M19 13v5a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5" />
  </svg>
);

export const AlertTriangleIcon: React.FC<IconProps> = ({ size = 18, className = '' }) => (
  <svg {...baseProps(size, className)}>
    <path d="M10.3 4.2L2.6 18a1.8 1.8 0 0 0 1.6 2.7h15.6a1.8 1.8 0 0 0 1.6-2.7L13.7 4.2a1.9 1.9 0 0 0-3.4 0z" />
    <path d="M12 9.5v4.2" />
    <circle cx="12" cy="16.8" r="0.8" fill="currentColor" stroke="none" />
  </svg>
);

export const InfoIcon: React.FC<IconProps> = ({ size = 18, className = '' }) => (
  <svg {...baseProps(size, className)}>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 11v5" />
    <circle cx="12" cy="8" r="0.8" fill="currentColor" stroke="none" />
  </svg>
);

export const BookOpenIcon: React.FC<IconProps> = ({ size = 18, className = '' }) => (
  <svg {...baseProps(size, className)}>
    <path d="M3 6.5A2.5 2.5 0 0 1 5.5 4H11a2 2 0 0 1 2 2v14a2 2 0 0 0-2-2H5.5A2.5 2.5 0 0 1 3 15.5V6.5z" />
    <path d="M21 6.5A2.5 2.5 0 0 0 18.5 4H13a2 2 0 0 0-2 2v14a2 2 0 0 1 2-2h5.5A2.5 2.5 0 0 0 21 15.5V6.5z" />
  </svg>
);

export const SearchIcon: React.FC<IconProps> = ({ size = 18, className = '' }) => (
  <svg {...baseProps(size, className)}>
    <circle cx="11" cy="11" r="7" />
    <path d="M20 20l-3.8-3.8" />
  </svg>
);

export const PrinterIcon: React.FC<IconProps> = ({ size = 18, className = '' }) => (
  <svg {...baseProps(size, className)}>
    <path d="M7 9V4h10v5" />
    <rect x="4" y="9" width="16" height="8" rx="2" />
    <path d="M7 14h10v6H7v-6z" />
  </svg>
);

export const ListChecksIcon: React.FC<IconProps> = ({ size = 18, className = '' }) => (
  <svg {...baseProps(size, className)}>
    <path d="M4 7l1.8 1.8L9 5.5" />
    <path d="M4 13l1.8 1.8L9 11.5" />
    <path d="M4 19l1.8 1.8L9 17.5" />
    <path d="M12 7h8" />
    <path d="M12 13h8" />
    <path d="M12 19h8" />
  </svg>
);

export const CompassIcon: React.FC<IconProps> = ({ size = 18, className = '' }) => (
  <svg {...baseProps(size, className)}>
    <circle cx="12" cy="12" r="9" />
    <polygon points="15.5 8.5 13.5 13.5 8.5 15.5 10.5 10.5 15.5 8.5" />
  </svg>
);

export const CalendarClockIcon: React.FC<IconProps> = ({ size = 18, className = '' }) => (
  <svg {...baseProps(size, className)}>
    <rect x="3" y="5" width="18" height="16" rx="2" />
    <path d="M8 3v4" />
    <path d="M16 3v4" />
    <path d="M3 10h18" />
    <path d="M12 13v3l2 1" />
  </svg>
);

export const ChevronDownIcon: React.FC<IconProps> = ({ size = 16, className = '' }) => (
  <svg {...baseProps(size, className)}>
    <path d="M6 9l6 6 6-6" />
  </svg>
);

export const XIcon: React.FC<IconProps> = ({ size = 16, className = '' }) => (
  <svg {...baseProps(size, className)}>
    <path d="M6 6l12 12" />
    <path d="M18 6l-12 12" />
  </svg>
);

export const SendIcon: React.FC<IconProps> = ({ size = 18, className = '' }) => (
  <svg {...baseProps(size, className)}>
    <path d="M21 3L10 14" />
    <path d="M21 3l-7 18-4-7-7-4 18-7z" />
  </svg>
);

export const PlusIcon: React.FC<IconProps> = ({ size = 18, className = '' }) => (
  <svg {...baseProps(size, className)}>
    <path d="M12 5v14" />
    <path d="M5 12h14" />
  </svg>
);

export const RefreshIcon: React.FC<IconProps> = ({ size = 18, className = '' }) => (
  <svg {...baseProps(size, className)}>
    <path d="M20 11a8 8 0 1 0 2 5.3" />
    <path d="M20 4v7h-7" />
  </svg>
);

export const CopyIcon: React.FC<IconProps> = ({ size = 16, className = '' }) => (
  <svg {...baseProps(size, className)}>
    <rect x="9" y="9" width="11" height="11" rx="2" />
    <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
  </svg>
);

export const CheckIcon: React.FC<IconProps> = ({ size = 16, className = '' }) => (
  <svg {...baseProps(size, className)}>
    <path d="M5 12.5l4.2 4.2L19 7" />
  </svg>
);

export const ClipboardListIcon: React.FC<IconProps> = ({ size = 18, className = '' }) => (
  <svg {...baseProps(size, className)}>
    <rect x="8" y="3" width="8" height="4" rx="1" />
    <path d="M16 5h2a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h2" />
    <path d="M9 12h6" />
    <path d="M9 16h4" />
  </svg>
);

export const BriefcaseIcon: React.FC<IconProps> = ({ size = 18, className = '' }) => (
  <svg {...baseProps(size, className)}>
    <rect x="3" y="7" width="18" height="13" rx="2" />
    <path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
    <path d="M3 12h18" />
  </svg>
);

export const SunIcon: React.FC<IconProps> = ({ size = 18, className = '' }) => (
  <svg {...baseProps(size, className)}>
    <circle cx="12" cy="12" r="4" />
    <path d="M12 3v2" />
    <path d="M12 19v2" />
    <path d="M4.9 4.9l1.4 1.4" />
    <path d="M17.7 17.7l1.4 1.4" />
    <path d="M3 12h2" />
    <path d="M19 12h2" />
    <path d="M4.9 19.1l1.4-1.4" />
    <path d="M17.7 6.3l1.4-1.4" />
  </svg>
);

export const LayersIcon: React.FC<IconProps> = ({ size = 18, className = '' }) => (
  <svg {...baseProps(size, className)}>
    <polygon points="12 3 3 8 12 13 21 8 12 3" />
    <path d="M3 13l9 5 9-5" />
    <path d="M3 18l9 5 9-5" />
  </svg>
);

export const TrashIcon: React.FC<IconProps> = ({ size = 16, className = '' }) => (
  <svg {...baseProps(size, className)}>
    <path d="M4 7h16" />
    <path d="M10 11v6" />
    <path d="M14 11v6" />
    <path d="M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12" />
    <path d="M9 7V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v3" />
  </svg>
);

export const CalendarIcon: React.FC<IconProps> = ({ size = 18, className = '' }) => (
  <svg {...baseProps(size, className)}>
    <rect x="3" y="5" width="18" height="16" rx="2" />
    <path d="M8 3v4" />
    <path d="M16 3v4" />
    <path d="M3 10h18" />
    <path d="M8 14h2" />
    <path d="M14 14h2" />
    <path d="M8 18h2" />
  </svg>
);

export const CalendarPlusIcon: React.FC<IconProps> = ({ size = 17, className = '' }) => (
  <svg {...baseProps(size, className)}>
    <rect x="3" y="5" width="18" height="16" rx="2" />
    <path d="M8 3v4" />
    <path d="M16 3v4" />
    <path d="M3 10h18" />
    <path d="M12 13v5" />
    <path d="M9.5 15.5h5" />
  </svg>
);

export const ChevronLeftIcon: React.FC<IconProps> = ({ size = 18, className = '' }) => (
  <svg {...baseProps(size, className)}>
    <path d="M15 6l-6 6 6 6" />
  </svg>
);

export const ChevronRightIcon: React.FC<IconProps> = ({ size = 18, className = '' }) => (
  <svg {...baseProps(size, className)}>
    <path d="M9 6l6 6-6 6" />
  </svg>
);

export const DownloadIcon: React.FC<IconProps> = ({ size = 17, className = '' }) => (
  <svg {...baseProps(size, className)}>
    <path d="M12 4v11" />
    <path d="M7.5 11.5L12 16l4.5-4.5" />
    <path d="M4 19h16" />
  </svg>
);

export const CheckCircleIcon: React.FC<IconProps> = ({ size = 16, className = '' }) => (
  <svg {...baseProps(size, className)}>
    <circle cx="12" cy="12" r="9" />
    <path d="M8.5 12.2l2.3 2.3 4.7-4.8" />
  </svg>
);

export const ClockIcon: React.FC<IconProps> = ({ size = 16, className = '' }) => (
  <svg {...baseProps(size, className)}>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 7v5l3.2 2" />
  </svg>
);

export const LockIcon: React.FC<IconProps> = ({ size = 15, className = '' }) => (
  <svg {...baseProps(size, className)}>
    <rect x="5" y="11" width="14" height="10" rx="2" />
    <path d="M8 11V8a4 4 0 0 1 8 0v3" />
  </svg>
);

export const RepeatIcon: React.FC<IconProps> = ({ size = 15, className = '' }) => (
  <svg {...baseProps(size, className)}>
    <path d="M17 2l3 3-3 3" />
    <path d="M4 11V9a4 4 0 0 1 4-4h12" />
    <path d="M7 22l-3-3 3-3" />
    <path d="M20 13v2a4 4 0 0 1-4 4H4" />
  </svg>
);

export const ListIcon: React.FC<IconProps> = ({ size = 17, className = '' }) => (
  <svg {...baseProps(size, className)}>
    <path d="M8 6h12" />
    <path d="M8 12h12" />
    <path d="M8 18h12" />
    <circle cx="4" cy="6" r="1" fill="currentColor" stroke="none" />
    <circle cx="4" cy="12" r="1" fill="currentColor" stroke="none" />
    <circle cx="4" cy="18" r="1" fill="currentColor" stroke="none" />
  </svg>
);

export const GridIcon: React.FC<IconProps> = ({ size = 17, className = '' }) => (
  <svg {...baseProps(size, className)}>
    <rect x="3" y="4" width="7" height="7" rx="1.5" />
    <rect x="14" y="4" width="7" height="7" rx="1.5" />
    <rect x="3" y="13" width="7" height="7" rx="1.5" />
    <rect x="14" y="13" width="7" height="7" rx="1.5" />
  </svg>
);

export const MapIcon: React.FC<IconProps> = ({ size = 17, className = '' }) => (
  <svg {...baseProps(size, className)}>
    <polygon points="3 6 9 3 15 6 21 3 21 18 15 21 9 18 3 21 3 6" />
    <path d="M9 3v15" />
    <path d="M15 6v15" />
  </svg>
);

export const LocateIcon: React.FC<IconProps> = ({ size = 17, className = '' }) => (
  <svg {...baseProps(size, className)}>
    <circle cx="12" cy="12" r="5" />
    <circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none" />
    <path d="M12 2v3" />
    <path d="M12 19v3" />
    <path d="M2 12h3" />
    <path d="M19 12h3" />
  </svg>
);


