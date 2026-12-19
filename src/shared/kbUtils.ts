import type {
  AreaId,
  GlossaryEntry,
  Guide,
  KnowledgeBase,
  Locale,
  Milestone,
  Phone,
  Pillar,
  PracticeBlock,
  Resource,
  Rule,
} from './types.ts';

export const CSS_COLOR_TOKENS: Readonly<Record<string, string>> = {
  '--color-page': '#FFF8EE',
  '--color-card': '#FFFFFF',
  '--color-ink': '#1F2A44',
  '--color-muted': '#4A5568',
  '--color-primary': '#2F5DA8',
  '--color-primary-pressed': '#234A87',
  '--color-starmate-bubble': '#EAF1FF',
  '--color-user-bubble': '#FFE9D6',
  '--color-border': '#737F93',
  '--color-confirmed-bg': '#E3F5EE',
  '--color-confirmed-text': '#14503D',
  '--color-confirm-needed-bg': '#FFF4D6',
  '--color-confirm-needed-text': '#6B4E00',
  '--color-crisis-bg': '#FEF3F2',
  '--color-crisis-text': '#7A271A',
  '--color-crisis-button': '#B42318',
  '--color-star-yellow': '#FFC83D',
};

export function detectBrowserLocale(languageList: readonly string[]): Locale {
  for (const raw of languageList) {
    const normalized = raw.trim().toLowerCase();
    if (normalized === 'en' || normalized.startsWith('en-')) return 'en';
    if (normalized === 'es' || normalized.startsWith('es-')) return 'es';
    if (
      normalized === 'zh-hant' ||
      normalized.startsWith('zh-hant-') ||
      normalized === 'zh-tw' ||
      normalized === 'zh-hk' ||
      normalized === 'zh-mo'
    ) {
      return 'zh-Hant';
    }
    if (
      normalized === 'zh-hans' ||
      normalized.startsWith('zh-hans-') ||
      normalized === 'zh-cn' ||
      normalized === 'zh-sg' ||
      normalized === 'zh'
    ) {
      return 'zh-Hans';
    }
  }
  return 'en';
}

export function servesArea(resource: Resource, area: AreaId, kb: KnowledgeBase): boolean {
  if (resource.areas.length === 0) return true;
  if (resource.areas.includes(area)) return true;
  const areaObj = kb.areas.find((a) => a.id === area);
  if (areaObj && resource.areas.includes(areaObj.group)) return true;
  if (resource.areas.includes('nys') || resource.areas.includes('us')) return true;
  return false;
}

export interface PlaceFilters {
  area: AreaId | '';
  topic: string;
  pillar: Pillar | '';
  search: string;
}

export function filterResources(
  resources: readonly Resource[],
  filters: PlaceFilters,
  kb: KnowledgeBase,
): Resource[] {
  const query = filters.search.trim().toLowerCase();
  return resources.filter((resource) => {
    if (filters.area && !servesArea(resource, filters.area, kb)) {
      return false;
    }
    if (filters.topic && !resource.topics.includes(filters.topic)) {
      return false;
    }
    if (filters.pillar && !resource.pillars.includes(filters.pillar)) {
      return false;
    }
    if (query && !resource.name.toLowerCase().includes(query)) {
      return false;
    }
    return true;
  });
}

export type ResolvedRef =
  | { kind: 'resource'; entry: Resource }
  | { kind: 'rule'; entry: Rule }
  | { kind: 'milestone'; entry: Milestone }
  | { kind: 'guide'; entry: Guide; stepNumber: number | null }
  | { kind: 'glossary'; entry: GlossaryEntry }
  | { kind: 'practice'; entry: PracticeBlock };

export function resolveSourceRef(ref: string, kb: KnowledgeBase): ResolvedRef | null {
  if (ref.startsWith('r:')) {
    const id = ref.slice(2);
    const entry = kb.resources.find((r) => r.id === id);
    return entry ? { kind: 'resource', entry } : null;
  }
  if (ref.startsWith('rule:')) {
    const id = ref.slice(5);
    const entry = kb.rules.find((r) => r.id === id);
    return entry ? { kind: 'rule', entry } : null;
  }
  if (ref.startsWith('m:')) {
    const id = ref.slice(2);
    const entry = kb.milestones.find((m) => m.id === id);
    return entry ? { kind: 'milestone', entry } : null;
  }
  if (ref.startsWith('guide:')) {
    const rest = ref.slice(6);
    const [id, stepStr] = rest.split('#');
    const entry = kb.guides.find((g) => g.id === id);
    if (!entry) return null;
    if (stepStr !== undefined) {
      const stepNum = Number(stepStr);
      if (!Number.isInteger(stepNum) || !entry.steps.some((s) => s.n === stepNum)) {
        return null;
      }
      return { kind: 'guide', entry, stepNumber: stepNum };
    }
    return { kind: 'guide', entry, stepNumber: null };
  }
  if (ref.startsWith('g:')) {
    const term = ref.slice(2);
    const entry = kb.glossary.find((g) => g.term === term);
    return entry ? { kind: 'glossary', entry } : null;
  }
  if (ref.startsWith('p:')) {
    const id = ref.slice(2);
    const entry = kb.practice_blocks.find((p) => p.id === id);
    return entry ? { kind: 'practice', entry } : null;
  }
  return null;
}

export function earliestCheckedDate(refs: readonly string[], kb: KnowledgeBase): string {
  const dates: string[] = [];
  for (const ref of refs) {
    const resolved = resolveSourceRef(ref, kb);
    if (!resolved) continue;
    if (resolved.kind === 'resource' || resolved.kind === 'rule') {
      dates.push(resolved.entry.checked_on);
    } else {
      dates.push(kb.meta.checked_on);
    }
  }
  if (dates.length === 0) return kb.meta.checked_on;
  dates.sort();
  return dates[0] ?? kb.meta.checked_on;
}

export function collectSourceUrls(refs: readonly string[], kb: KnowledgeBase): string[] {
  const seen = new Set<string>();
  const urls: string[] = [];
  const add = (url: string) => {
    if (url && !seen.has(url)) {
      seen.add(url);
      urls.push(url);
    }
  };
  for (const ref of refs) {
    const resolved = resolveSourceRef(ref, kb);
    if (!resolved) continue;
    if (resolved.kind === 'resource') {
      add(resolved.entry.url);
      for (const s of resolved.entry.sources) add(s);
    } else if (resolved.kind === 'rule') {
      for (const s of resolved.entry.sources) add(s.url);
    } else if (resolved.kind === 'glossary') {
      add(resolved.entry.source_url);
    } else if (resolved.kind === 'milestone') {
      for (const nested of collectSourceUrls(resolved.entry.sources, kb)) add(nested);
    } else if (resolved.kind === 'guide') {
      const steps =
        resolved.stepNumber !== null
          ? resolved.entry.steps.filter((s) => s.n === resolved.stepNumber)
          : resolved.entry.steps;
      for (const st of steps) {
        for (const nested of collectSourceUrls(st.sources, kb)) add(nested);
      }
    }
  }
  return urls;
}

export function formatPhoneHref(phone: Phone): string {
  return phone.kind === 'text' ? `sms:${phone.dial}` : `tel:${phone.dial}`;
}

export function formatDomainHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

/**
 * Formats compact source link labels for a card's URL list.
 * Unique hosts show just the host (e.g. "opwdd.ny.gov").
 * When two or more URLs share the same host, appends a short distinguishing path
 * segment (e.g. "acces.nysed.gov/…/transition-services") so links never repeat identically.
 */
export function formatSourceUrlLabels(urls: readonly string[]): string[] {
  const hosts = urls.map((u) => formatDomainHost(u));
  const hostCounts = new Map<string, number>();
  for (const h of hosts) {
    hostCounts.set(h, (hostCounts.get(h) ?? 0) + 1);
  }

  const parsedParts = urls.map((u) => {
    try {
      const parsed = new URL(u);
      const rawSegments = parsed.pathname
        .split('/')
        .map((s) => {
          try {
            return decodeURIComponent(s).trim();
          } catch {
            return s.trim();
          }
        })
        .filter((s) => s.length > 0);
      return {
        segments: rawSegments,
        search: parsed.search,
        hash: parsed.hash,
      };
    } catch {
      return { segments: [] as string[], search: '', hash: '' };
    }
  });

  const baseLabels = urls.map((u, idx) => {
    const host = hosts[idx] ?? u;
    if ((hostCounts.get(host) ?? 0) <= 1) {
      return host;
    }
    const { segments, search, hash } = parsedParts[idx]!;
    if (segments.length === 0) {
      if (search) return `${host}${search}`;
      if (hash) return `${host}${hash}`;
      return `${host}/`;
    }
    const last = segments[segments.length - 1]!;
    if (segments.length === 1) {
      return `${host}/${last}`;
    }
    return `${host}/…/${last}`;
  });

  // Second pass: if two URLs on the same host share the same last segment, include 2 segments or query/hash
  const labelCounts = new Map<string, number>();
  for (const lbl of baseLabels) {
    labelCounts.set(lbl, (labelCounts.get(lbl) ?? 0) + 1);
  }

  return baseLabels.map((lbl, idx) => {
    if ((labelCounts.get(lbl) ?? 0) <= 1) {
      return lbl;
    }
    const host = hosts[idx] ?? urls[idx]!;
    const { segments, search, hash } = parsedParts[idx]!;
    if (segments.length >= 2) {
      const tail = segments.slice(-2).join('/');
      const candidate = segments.length > 2 ? `${host}/…/${tail}` : `${host}/${tail}`;
      if (search) return `${candidate}${search}`;
      return candidate;
    }
    if (search) return `${lbl}${search}`;
    if (hash) return `${lbl}${hash}`;
    return `${lbl} (${idx + 1})`;
  });
}

/**
 * Lightweight language tag detector for mixed-language quotes (Section I8).
 */
export function detectTextLang(text: string, fallback: Locale = 'en'): string {
  if (/[\u4E00-\u9FFF]/.test(text)) {
    return fallback === 'zh-Hans' || fallback === 'zh-Hant' ? fallback : 'zh';
  }
  if (/[áéíóúüñ¿¡]/i.test(text)) {
    return 'es';
  }
  return 'en';
}

